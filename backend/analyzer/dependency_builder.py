import os

from analyzer.models import Dependency


def normalize_path(path):
    return os.path.normpath(path).replace("\\", "/")


def get_module_name(file_path):
    path_without_extension = os.path.splitext(file_path)[0]

    return path_without_extension.replace(
        os.sep,
        "."
    )


def build_path_index(analysis):
    """
    Map "path without extension" -> file, once, so each import can be
    resolved with a dictionary lookup instead of scanning every file.

    Folder imports such as "./components" are also registered, so they
    resolve to components/index.(js|ts|tsx|jsx).
    """

    path_index = {}

    for code_file in analysis.files:

        without_extension = os.path.splitext(
            normalize_path(code_file.path)
        )[0]

        path_index.setdefault(without_extension, code_file)

        if without_extension.endswith("/index"):
            path_index.setdefault(
                without_extension[:-len("/index")],
                code_file
            )

    return path_index


def build_module_lookup(analysis, python_only=False):
    """Map package-style module names to analyzed files."""
    module_lookup = {}

    for code_file in analysis.files:
        if python_only and code_file.language != "Python":
            continue

        path = normalize_path(code_file.path)
        without_extension = os.path.splitext(path)[0]
        parts = without_extension.split("/") if without_extension else []

        if parts and parts[-1] == "__init__":
            parts.pop()

        if not parts:
            continue

        module_lookup.setdefault(".".join(parts), code_file)
        if code_file.language == "Python" and parts[0] == "src" and len(parts) > 1:
            # Register the import name for the conventional
            # src/<package>/ layout.
            module_lookup.setdefault(".".join(parts[1:]), code_file)

    return module_lookup


def lookup_module_with_parents(parts, module_lookup):
    parts = list(parts)
    while parts:
        target = module_lookup.get(".".join(parts))
        if target is not None:
            return target
        parts.pop()
    return None


def find_python_target(source_file, imported_module, module_lookup):
    if imported_module.startswith("."):
        level = len(imported_module) - len(imported_module.lstrip("."))
        remainder = imported_module[level:]

        source_parts = normalize_path(source_file).split("/")
        source_parts = source_parts[:-1]
        if source_parts and source_parts[0] == "src":
            source_parts = source_parts[1:]

        # The source file's directory is its package context. One leading
        # dot stays in that package; each additional dot moves up a level.
        package_parts = source_parts[:max(0, len(source_parts) - level + 1)]
        imported_parts = remainder.split(".") if remainder else []
        return lookup_module_with_parents(
            package_parts + imported_parts,
            module_lookup,
        )

    return lookup_module_with_parents(imported_module.split("."), module_lookup)


def find_target_file(source_file, imported_module, module_lookup, path_index,
                     source_language="", python_module_lookup=None):
    if source_language == "Python":
        return find_python_target(
            source_file,
            imported_module,
            python_module_lookup or module_lookup,
        )

    # JavaScript / TypeScript relative import
    if imported_module.startswith("."):

        source_directory = os.path.dirname(source_file)

        possible_path = normalize_path(
            os.path.join(
                source_directory,
                imported_module
            )
        )

        # Try the path as written (handles "./Dock"), then without an
        # extension (handles "./Dock.tsx" or "./sound.js").
        target = path_index.get(possible_path)

        if target is None:
            target = path_index.get(
                os.path.splitext(possible_path)[0]
            )

        return target

    # Python-style module lookup
    target = module_lookup.get(imported_module)

    if target is not None:
        return target

    # Try parent Python modules
    parts = imported_module.split(".")

    while len(parts) > 1:

        parts.pop()

        possible_module = ".".join(parts)

        target = module_lookup.get(
            possible_module
        )

        if target is not None:
            return target

    return None


def build_dependencies(analysis):

    dependencies = []
    seen = set()

    module_lookup = build_module_lookup(analysis)
    python_module_lookup = build_module_lookup(analysis, python_only=True)
    path_index = build_path_index(analysis)

    for code_file in analysis.files:

        source_file = code_file.path

        for imported_module in code_file.imports:

            target = find_target_file(
                source_file,
                imported_module,
                module_lookup,
                path_index,
                code_file.language,
                python_module_lookup,
            )

            if target is None:
                continue

            target_file = target.path

            if source_file == target_file:
                continue

            key = (source_file, target_file)

            if key in seen:
                continue

            seen.add(key)

            dependencies.append(
                Dependency(
                    source=source_file,
                    target=target_file
                )
            )

    return dependencies
