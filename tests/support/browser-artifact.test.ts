import { execFile } from "node:child_process";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { browserArtifact } from "../../scripts/ci/browser-artifact.mjs";
import {
  browserSettings,
  buildBrowser,
  validateBrowserBuild,
} from "../../scripts/build/browser.mjs";
import { withNextBuildLock } from "../../scripts/build/next.mjs";

const run = promisify(execFile);
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function put(root: string, path: string, content: string) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
}
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "pollingpops-browser-transport-"));
  roots.push(root);
  const env = { NEXT_PUBLIC_LABEL: "transport" };
  const settings = browserSettings("beta", { env });
  const output = `apps/web/${settings.dist}`;
  const archive = join(root, "artifacts/browser.tar.gz");
  await put(root, "apps/web/app/page.tsx", "export default () => null;");
  await put(root, "apps/web/public/fixture.txt", "public asset");
  await put(root, "scripts/prepare-playwright-next.mjs", "// fixture preparation");
  await buildBrowser(settings, {
    root,
    build: async (_app: string, options: any) => {
      await options.beforeBuild();
      await put(root, `${output}/BUILD_ID`, "transport-build");
      await put(root, `${output}/static/chunks/main.js`, "// client chunk");
      await put(root, `${output}/standalone/apps/web/server.js`, "// server");
      await put(root, `${output}/standalone/node_modules/dependency/index.js`, "// dependency");
      const link = join(root, output, "standalone/apps/web/node_modules/dependency");
      await mkdir(dirname(link), { recursive: true });
      await symlink("../../../node_modules/dependency", link);
      await options.afterBuild();
    },
  });
  await put(root, `${output}/cache/compiler.bin`, "compiler cache must not travel");
  return { root, env, settings, output, archive };
}

describe("same-run browser artifact handoff", () => {
  it("round-trips only required runtime files and preserves relative dependency links", async () => {
    const { root, env, settings, output, archive } = await fixture();
    const packed = await browserArtifact("pack", "beta", archive, { root, env });
    expect(packed!.bytes).toBeGreaterThan(0);
    const names = (await run("tar", ["-tzf", archive])).stdout.split("\n").filter(Boolean);
    expect(names).toContain("BUILD_ID");
    expect(names).toContain("browser-build.json");
    expect(
      names.every(
        (name) =>
          ["BUILD_ID", "browser-build.json"].includes(name) || name.startsWith("standalone/"),
      ),
    ).toBe(true);
    await rm(join(root, output), { recursive: true });
    await browserArtifact("restore", "beta", archive, { root, env });
    await expect(validateBrowserBuild(settings, root)).resolves.toMatchObject({ role: "beta" });
    const link = join(root, output, "standalone/apps/web/node_modules/dependency");
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readlink(link)).toBe("../../../node_modules/dependency");
    expect(await readFile(join(link, "index.js"), "utf8")).toBe("// dependency");
    await expect(lstat(join(root, output, "cache"))).rejects.toThrow();
    await expect(lstat(join(root, output, "static"))).rejects.toThrow();
  });

  it("removes a restored output whose source proof or role does not match", async () => {
    const { root, env, output, archive } = await fixture();
    await browserArtifact("pack", "beta", archive, { root, env });
    await expect(browserArtifact("restore", "core", archive, { root, env })).rejects.toThrow(
      /role/,
    );
    await expect(
      lstat(join(root, "apps/web/.next-browser-core/browser-build.json")),
    ).rejects.toThrow();
    await put(root, "apps/web/app/page.tsx", "changed source");
    await expect(browserArtifact("restore", "beta", archive, { root, env })).rejects.toThrow(
      /sourceDigest/,
    );
    await expect(lstat(join(root, output, "browser-build.json"))).rejects.toThrow();
    expect(await readFile(join(root, output, "cache/compiler.bin"), "utf8")).toBe(
      "compiler cache must not travel",
    );
  });

  it("restores into a different checkout path with the same proved sources", async () => {
    const { root, env, settings, archive } = await fixture();
    await browserArtifact("pack", "beta", archive, { root, env });
    const consumer = await mkdtemp(join(tmpdir(), "pollingpops-browser-consumer-"));
    roots.push(consumer);
    for (const path of ["apps/web/app", "apps/web/public", "scripts"]) {
      await mkdir(dirname(join(consumer, path)), { recursive: true });
      await cp(join(root, path), join(consumer, path), { recursive: true });
    }
    await browserArtifact("restore", "beta", archive, { root: consumer, env });
    await expect(validateBrowserBuild(settings, consumer)).resolves.toMatchObject({ role: "beta" });
    expect(
      await readFile(
        join(
          consumer,
          "apps/web/.next-browser-beta/standalone/apps/web/node_modules/dependency/index.js",
        ),
        "utf8",
      ),
    ).toBe("// dependency");
  });

  it("refuses to package an unproved or actively served output", async () => {
    const { root, env, settings, output, archive } = await fixture();
    await withNextBuildLock(
      "web",
      settings.dist,
      async () => {
        await expect(browserArtifact("pack", "beta", archive, { root, env })).rejects.toThrow(
          /busy/,
        );
        await expect(browserArtifact("restore", "beta", archive, { root, env })).rejects.toThrow(
          /busy/,
        );
      },
      { repositoryRoot: root },
    );
    await rm(join(root, output, "browser-build.json"));
    await expect(browserArtifact("pack", "beta", archive, { root, env })).rejects.toThrow(
      /metadata is missing/,
    );
  });

  it("preserves an existing valid runtime and cache when extraction fails before installation", async () => {
    const { root, env, settings, output, archive } = await fixture();
    await mkdir(dirname(archive), { recursive: true });
    await writeFile(archive, "invalid archive");
    await expect(browserArtifact("restore", "beta", archive, { root, env })).rejects.toThrow();
    await expect(validateBrowserBuild(settings, root)).resolves.toMatchObject({ role: "beta" });
    expect(await readFile(join(root, output, "cache/compiler.bin"), "utf8")).toBe(
      "compiler cache must not travel",
    );
  });

  it("does not write through an archive symlink or replace valid output on unsafe extraction", async () => {
    const { root, env, settings, archive } = await fixture();
    const outside = join(root, "outside");
    const linkSource = join(root, "archive-link");
    const fileSource = join(root, "archive-file");
    await mkdir(outside);
    await mkdir(dirname(archive), { recursive: true });
    await mkdir(join(linkSource, "standalone"), { recursive: true });
    await symlink(outside, join(linkSource, "standalone/escape"));
    await put(linkSource, "BUILD_ID", "build");
    await put(linkSource, "browser-build.json", "{}");
    await put(fileSource, "standalone/escape/owned", "owned");
    // Use separate source directories so tar records the link before the file under its path.
    await run("tar", [
      "-czf",
      archive,
      "-C",
      linkSource,
      "BUILD_ID",
      "browser-build.json",
      "standalone",
      "-C",
      fileSource,
      "standalone/escape/owned",
    ]);
    await expect(browserArtifact("restore", "beta", archive, { root, env })).rejects.toThrow();
    await expect(lstat(join(outside, "owned"))).rejects.toThrow();
    await expect(validateBrowserBuild(settings, root)).resolves.toMatchObject({ role: "beta" });
  });
});
