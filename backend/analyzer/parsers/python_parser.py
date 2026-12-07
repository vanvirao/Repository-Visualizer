import ast

from analyzer.models import CodeFile


def parse_python_file(file_path, relative_path):
    with open(file_path, "r", encoding="utf-8") as file:
        source_code = file.read()

    tree = ast.parse(source_code)

    functions = []
    classes = []
    imports = []

    for node in ast.walk(tree):

        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            functions.append(node.name)

        elif isinstance(node, ast.ClassDef):
            classes.append(node.name)

        elif isinstance(node, ast.Import):
            for alias in node.names:
                imports.append(alias.name)

        elif isinstance(node, ast.ImportFrom):
            base = "." * node.level + (node.module or "")

            for alias in node.names:
                if alias.name == "*":
                    imports.append(base)
                elif not node.module:
                    imports.append(base + alias.name)
                else:
                    # Try the imported symbol as a submodule first; the
                    # resolver falls back to the containing module.
                    imports.append(f"{base}.{alias.name}")

    return CodeFile(
        path=relative_path,
        language="Python",
        functions=functions,
        classes=classes,
        imports=imports
    )
