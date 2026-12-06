import {
    add,
    install,
    loadProject,
    PackageError,
    remove,
    update,
    type AddTarget,
    type Lockfile,
    type PkgIO,
    type Project as PkgProject,
} from "@katnip-org/compiler/packages";
import { bytesToContent, findEntry, Project, ProjectContent, TerminalContent } from "./state.svelte";
import { mkdirp } from "./package";
import type { FilesystemDirectory, FilesystemEntry } from "./types";

const segments = (path: string) => path.split("/").filter(Boolean);
const bytes = (c: string | Uint8Array) => (typeof c === "string" ? new TextEncoder().encode(c) : c);

function dirAt(path: string): FilesystemDirectory | null {
    const entry = findEntry(path)?.entry;
    return entry?.type === "directory" ? entry : null;
}

/** The parent folder of `path` (created if missing) and the last segment. */
function parentOf(path: string) {
    const segs = segments(path);
    const name = segs.pop()!;
    return { parent: mkdirp(Project.files, segs), name };
}

function setFile(dir: FilesystemDirectory, name: string, data: Uint8Array) {
    const existing = dir.files[name];
    if (existing?.type === "file") {
        ProjectContent[existing.contentIdx] = bytesToContent(data);
        return;
    }
    const base = dir.path === "/" ? "" : dir.path;
    const contentIdx = ProjectContent.push(bytesToContent(data)) - 1;
    dir.files[name] = { type: "file", name, path: `${base}/${name}`, contentIdx };
}

const io: PkgIO = {
    async fetch(url) {
        // Needs CORS on the host; a .kpkg on a server without it can't be added from the browser
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
    },
    async readFile(path) {
        const entry = findEntry(path)?.entry;
        return entry?.type === "file" ? bytes(ProjectContent[entry.contentIdx]) : null;
    },
    async writeFile(path, data) {
        const { parent, name } = parentOf(path);
        setFile(parent, name, data);
    },
    async readTree(dir, skip) {
        const out = new Map<string, Uint8Array>();
        const walk = (entry: FilesystemEntry, rel: string) => {
            if (rel && skip?.(rel)) return;
            if (entry.type === "file") out.set(rel, bytes(ProjectContent[entry.contentIdx]));
            else for (const child of Object.values(entry.files)) walk(child, rel ? `${rel}/${child.name}` : child.name);
        };
        const root = dirAt(dir);
        if (root) walk(root, "");
        return out;
    },
    async listDirs(dir) {
        return Object.values(dirAt(dir)?.files ?? {}).filter((e) => e.type === "directory").map((e) => e.name);
    },
    async writeTree(dir, files) {
        // Built off to the side and swapped in, so it's atomic like the interface asks
        const { parent, name } = parentOf(dir);
        const base = parent.path === "/" ? "" : parent.path;
        const fresh: FilesystemDirectory = { type: "directory", name, path: `${base}/${name}`, files: {} };
        for (const [rel, data] of files) {
            const segs = segments(rel);
            const file = segs.pop()!;
            setFile(mkdirp(fresh, segs), file, data);
        }
        parent.files[name] = fresh;
    },
    async remove(dir) {
        const found = findEntry(dir);
        if (found?.parent) delete found.parent.files[found.entry.name];
    },
};

const log = (text: string, kind: "log" | "error" = "log") => void TerminalContent.push({ text, kind });

function printLock(lock: Lockfile) {
    for (const lib of [...lock.libs].sort((a, b) => a.name.localeCompare(b.name))) log(`  ${lib.name} ${lib.version}`);
}

/** Runs a package command against the project root, printing a PackageError like the CLI does. */
async function run(label: string, command: (project: PkgProject) => Promise<void>) {
    log(`-- ${label} --`);
    try {
        await command(await loadProject("/", io));
    } catch (err) {
        if (!(err instanceof PackageError)) throw err;
        log(`error[${err.code}]: ${err.message}`, "error");
    }
}

/** `katnip add`: an https:// .kpkg URL, or a path in the project to a .kpkg or a library folder (`--path`). */
export function addLibrary(target: string) {
    // A GitHub "blob" link is an HTML page without CORS; the raw file is the same .kpkg and allows CORS
    target = target.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//, "https://raw.githubusercontent.com/$1/");
    const isUrl = /^[a-z]+:\/\//i.test(target);
    const relative = segments(target).join("/");
    const where: AddTarget = isUrl ? { source: target } : dirAt(`/${relative}`) ? { path: relative } : { source: relative };
    return run(`add ${target}`, async (project) => {
        const result = await add(project, io, where, {
            confirm: async (question) => confirm(question),
        });
        if ("cancelled" in result) return log("Nothing changed.");
        log(`Added ${result.added.name} ${result.lock.libs.find((lib) => lib.name === result.added.name)?.version}`);
        printLock(result.lock);
    });
}

export const updateLibraries = () => run("update", async (project) => printLock(await update(project, io)));

export const installLibraries = () =>
    run("install", async (project) => log(`Installed ${(await install(project, io)).libs.length} libraries.`));

export const removeLibrary = (name: string) =>
    run(`remove ${name}`, async (project) => {
        printLock(await remove(project, io, name));
        log(`Removed ${name}.`);
    });
