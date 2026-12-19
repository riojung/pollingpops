import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { Buffer } from "node:buffer";
import process from "node:process";
import { constants } from "node:fs";
import { mkdir, open, readFile, lstat, link, unlink } from "node:fs/promises";
import { join } from "node:path";

function checkedKey(value, variable) {
  const key = value.trim();
  if (!/^[A-Za-z0-9+/]{43}=$/.test(key) || Buffer.from(key, "base64").toString("base64") !== key)
    throw new Error(variable + " must be a base64-encoded 32-byte key");
  return key;
}

async function configuredKey(root, environment, variable) {
  if (environment[variable]?.trim()) return checkedKey(environment[variable], variable);
  let dotenv = "";
  try {
    dotenv = await readFile(join(root, ".env"), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const field = dotenv.split(/\r?\n/u).find((line) => {
    const name = line
      .split("=", 1)[0]
      ?.trim()
      .replace(/^export\s+/u, "");
    return name === variable;
  });
  const configured = field
    ?.slice(field.indexOf("=") + 1)
    .trim()
    .match(/^(?:"([^"]*)"|'([^']*)'|([^#]*))/u);
  const value = configured?.[1] ?? configured?.[2] ?? configured?.[3];
  return value?.trim() ? checkedKey(value, variable) : undefined;
}

async function storedKey(directory, filename, variable) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0)
    throw new Error("Local credential key directory must be a private directory (mode 0700)");
  const path = join(directory, filename);
  const temporary = join(directory, `.credential-${randomUUID()}`);
  const file = await open(
    temporary,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    0o600,
  );
  try {
    await file.writeFile(`${randomBytes(32).toString("base64")}\n`);
  } finally {
    await file.close();
  }
  try {
    await link(temporary, path);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  } finally {
    await unlink(temporary);
  }
  const saved = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await saved.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 128)
      throw new Error("Local credential key must be a private file (mode 0600)");
    return checkedKey(await saved.readFile("utf8"), variable);
  } finally {
    await saved.close();
  }
}

/** Local development only. Keep the wrapping key outside Git and out of command output. */
export async function localAdminCredentialKey(root, environment = process.env) {
  const variable = "OPERATOR_CREDENTIAL_KEY";
  return (
    (await configuredKey(root, environment, variable)) ??
    storedKey(join(root, "data", "admin"), "credential.key", variable)
  );
}

/** Linked worktrees share the local deployment database and must use the same wrapping key. */
export async function localAuthoringAiSettingsCredentialKey(root, environment = process.env) {
  const variable = "AUTHORING_AI_SETTINGS_CREDENTIAL_KEY";
  const explicit = await configuredKey(root, environment, variable);
  if (explicit) return explicit;
  const commonDirectory = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  ).trim();
  return storedKey(join(commonDirectory, "polling-pops"), "authoring-ai-settings.key", variable);
}
