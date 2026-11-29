import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { browserSettings, validateBrowserBuild } from "../build/browser.mjs";
import { withNextBuildLock } from "../build/next.mjs";
import { preparePlaywrightNext } from "../prepare-playwright-next.mjs";

const run = promisify(execFile);
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const entries = ["BUILD_ID", "browser-build.json", "standalone"];

// Only same-run CI artifacts use this transport. The tar keeps pnpm symlinks and
// hidden Next files intact; compiler caches and duplicate outer static files stay local.
export async function browserArtifact(
  mode,
  role,
  archivePath,
  { root = repositoryRoot, env = process.env } = {},
) {
  if (!["pack", "restore"].includes(mode) || !archivePath)
    throw new Error("Expected pack|restore, browser role, and archive path");
  const settings = browserSettings(role, { env });
  const web = join(root, "apps/web");
  const output = join(web, settings.dist);
  const archive = resolve(archivePath);
  const insideOutput = relative(output, archive);
  if (insideOutput === "" || (!insideOutput.startsWith(`..${sep}`) && insideOutput !== ".."))
    throw new Error("Browser archive must be outside the compiler output");

  return withNextBuildLock(
    "web",
    settings.dist,
    async () => {
      if (mode === "pack") {
        await validateBrowserBuild(settings, root);
        await mkdir(dirname(archive), { recursive: true });
        await run("tar", ["-czf", archive, "-C", output, "--", ...entries]);
        const bytes = (await stat(archive)).size;
        process.stdout.write(`[browser-artifact] role=${role} compressedBytes=${bytes}\n`);
        return { bytes };
      }

      // Same-filesystem staging lets installation move entries without copying
      // the runtime. Its .next prefix also stays outside source provenance.
      const temporary = await mkdtemp(join(web, `${settings.dist}-restore-`));
      let installing = false;
      try {
        // Extract only expected roots into a fresh directory. Do not enable tar's
        // absolute-name, overwrite, dereference, or directory-symlink overrides.
        await run("tar", [
          "-xzf",
          archive,
          "-C",
          temporary,
          "--no-same-owner",
          "--no-same-permissions",
          "--",
          ...entries,
        ]);
        if (
          !(await lstat(join(temporary, "BUILD_ID"))).isFile() ||
          !(await lstat(join(temporary, "browser-build.json"))).isFile() ||
          !(await lstat(join(temporary, "standalone"))).isDirectory()
        )
          throw new Error(
            "Browser archive must contain regular metadata and a standalone directory",
          );
        installing = true;
        await preparePlaywrightNext(web, settings.dist);
        await mkdir(output, { recursive: true });
        for (const entry of entries) await rename(join(temporary, entry), join(output, entry));
        await validateBrowserBuild(settings, root);
      } catch (error) {
        if (installing) await preparePlaywrightNext(web, settings.dist);
        throw error;
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    },
    { repositoryRoot: root },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, role, archive, ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error("Unexpected browser artifact arguments");
  await browserArtifact(mode, role, archive).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
