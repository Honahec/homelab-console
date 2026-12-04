import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../starter/.github/scripts/configure-ssh.sh", import.meta.url));

test("retries a missing pinned host key and trusts only the matching key", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "homelab-ssh-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const host = "ssh.example.com";
  const port = "2222";
  const sshDir = join(cwd, "ssh");
  const knownHosts = join(sshDir, "known_hosts");
  function hostKey(type) {
    const path = join(cwd, type);
    execFileSync("ssh-keygen", ["-q", "-t", type, "-N", "", "-f", path]);
    const [algorithm, key] = readFileSync(path + ".pub", "utf8").split(" ");
    return `[${host}]:${port} ${algorithm} ${key}\n`;
  }
  const ed25519 = hostKey("ed25519");
  const ecdsa = hostKey("ecdsa");
  const identity = join(cwd, "ed25519");
  const fingerprint = execFileSync("ssh-keygen", ["-l", "-E", "sha256", "-f", identity + ".pub"], {
    encoding: "utf8",
  }).split(" ")[1];
  writeFileSync(join(cwd, "ssh-keyscan"), `#!/bin/sh
case "$6" in
  ed25519)
    if [ ! -e scanned-ed25519 ]; then
      touch scanned-ed25519
      exit 1
    fi
    printf '%s' "$TEST_ED25519"
    ;;
  *ecdsa*) printf '%s' "$TEST_ECDSA" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
  writeFileSync(join(cwd, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });

  const configure = (pin) => spawnSync("sh", [script, host, port, pin, identity, sshDir], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: `${cwd}:${process.env.PATH}`, TEST_ED25519: ed25519, TEST_ECDSA: ecdsa },
  });
  const retried = configure(fingerprint);
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(readFileSync(knownHosts, "utf8"), ed25519);

  const mismatched = configure("SHA256:" + "A".repeat(43));
  assert.equal(mismatched.status, 1, mismatched.stderr);
  assert.match(mismatched.stderr, /SSH host key fingerprint does not match/);
  assert.equal(readFileSync(knownHosts, "utf8"), ed25519);
});
