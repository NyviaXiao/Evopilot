"""Small persistent namespace runner for EvoPilot's trusted-dedicated Python REPL."""

import ast
import json
import os
import sys
import tempfile
import traceback


_control = os.fdopen(os.dup(sys.stdin.fileno()), "r", encoding="utf-8")
_protocol = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", buffering=1)
_kernel_stdout = sys.stdout
_kernel_stderr = sys.stderr
_devnull = os.open(os.devnull, os.O_RDWR)
os.dup2(_devnull, sys.stdin.fileno())
os.dup2(_devnull, sys.stdout.fileno())
os.close(_devnull)


def _emit(frame):
    _protocol.write(json.dumps(frame, ensure_ascii=False) + "\n")
    _protocol.flush()


def _new_namespace():
    return {"__name__": "__main__", "__builtins__": __builtins__}


def _execute(source, namespace):
    tree = ast.parse(source, filename="<evopilot-python-repl>", mode="exec")
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = tree.body.pop()
        if tree.body:
            exec(compile(tree, "<evopilot-python-repl>", "exec"), namespace, namespace)
        expression = ast.fix_missing_locations(ast.Expression(last.value))
        value = eval(compile(expression, "<evopilot-python-repl>", "eval"), namespace, namespace)
        if value is not None:
            print(repr(value))
    else:
        exec(compile(tree, "<evopilot-python-repl>", "exec"), namespace, namespace)


def main():
    namespace = _new_namespace()
    _emit({"type": "ready"})
    for line in _control:
        request = json.loads(line)
        request_id = request["id"]
        action = request["action"]
        stdout = ""
        stderr = ""
        error = None
        if action == "execute":
            try:
                with tempfile.TemporaryFile() as native_stdout, tempfile.TemporaryFile() as native_stderr:
                    saved_stdout = os.dup(sys.stdout.fileno())
                    saved_stderr = os.dup(sys.stderr.fileno())
                    try:
                        os.dup2(native_stdout.fileno(), sys.stdout.fileno())
                        os.dup2(native_stderr.fileno(), sys.stderr.fileno())
                        sys.stdout = _kernel_stdout
                        sys.stderr = _kernel_stderr
                        _execute(request["code"], namespace)
                    except BaseException:
                        error = traceback.format_exc()
                        sys.stderr.write(error)
                    finally:
                        sys.stdout = _kernel_stdout
                        sys.stderr = _kernel_stderr
                        _kernel_stdout.flush()
                        _kernel_stderr.flush()
                        os.dup2(saved_stdout, sys.stdout.fileno())
                        os.dup2(saved_stderr, sys.stderr.fileno())
                        os.close(saved_stdout)
                        os.close(saved_stderr)
                    native_stdout.seek(0)
                    native_stderr.seek(0)
                    native_out = native_stdout.read().decode("utf-8", errors="replace")
                    native_err = native_stderr.read().decode("utf-8", errors="replace")
                    stdout = native_out
                    stderr = native_err
            except BaseException:
                if error is None:
                    error = traceback.format_exc()
        elif action == "close":
            _emit({"type": "result", "id": request_id, "stdout": "", "stderr": "", "error": None})
            continue
        else:
            error = f"Unsupported Python REPL action: {action}"
        _emit({"type": "result", "id": request_id, "stdout": stdout, "stderr": stderr, "error": error})


if __name__ == "__main__":
    main()
