import { compileToSb3, type AssetReader, type ImportResolver } from "@katnip-org/compiler";
import { packageResolver } from "@katnip-org/compiler/packages";
import { Project, ProjectContent } from "./state.svelte";
import { settings } from "./settings.svelte";
import type { FilesystemEntry, FilesystemFile } from "./types";

function lookup(path: string): FilesystemFile | null {
    let node: FilesystemEntry = Project.files;
    for (const seg of path.split("/").filter(Boolean)) {
        if (node.type !== "directory") return null;
        node = node.files[seg];
        if (!node) return null;
    }
    return node.type === "file" ? node : null;
}

function text(c: string | Uint8Array): string {
    return typeof c === "string" ? c : new TextDecoder().decode(c);
}
function bytes(c: string | Uint8Array): Uint8Array {
    return typeof c === "string" ? new TextEncoder().encode(c) : c;
}

function resolvePath(specifier: string, fromPath: string) {
    // Bare asset paths are sibling-relative: "cat.png" from /a/b.knip is /a/cat.png. Bare imports never get here: they name packages
    const relative = /^[./]/.test(specifier) ? specifier : `./${specifier}`;
    return new URL(relative, `file://${fromPath}`).pathname;
}

const resolveFile: ImportResolver = (specifier, fromPath) => {
    const path = resolvePath(specifier.endsWith(".knip") ? specifier : `${specifier}.knip`, fromPath);
    const file = lookup(path);
    return file ? { path, source: text(ProjectContent[file.contentIdx]) } : null;
}

/** Manifests and the lock, for package imports. */
function readText(path: string) {
    const file = lookup(path);
    return file ? text(ProjectContent[file.contentIdx]) : null;
}

const readAsset: AssetReader = (specifier, fromPath) => {
    const file = lookup(resolvePath(specifier, fromPath));
    return file ? bytes(ProjectContent[file.contentIdx]) : null;
}

/** Shared by the compile button and editor diagnostics so both see the same imports/assets. */
export function compilerOptions(path: string) {
    return { path, resolve: packageResolver(path, resolveFile, readText), readAsset, compression: settings().compression };
}

export function compile(entry: FilesystemFile) {
    return compileToSb3(text(ProjectContent[entry.contentIdx]), compilerOptions(entry.path));
}

export function compilePath(path: string) {
    if (!path.endsWith(".knip")) return null;

    const entry = lookup(path);
    return entry ? compile(entry) : null;
}