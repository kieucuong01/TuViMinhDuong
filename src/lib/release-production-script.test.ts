import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageJson = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8"),
) as { scripts?: Record<string, string> };
const releaseScript = readFileSync(
  fileURLToPath(new URL("../../scripts/release-production.ps1", import.meta.url)),
  "utf8",
);
const releaseGuide = readFileSync(
  fileURLToPath(new URL("../../docs/agent/manual-release.md", import.meta.url)),
  "utf8",
);

describe("production release command", () => {
  it("exposes one npm command for verify, commit, push, and deploy", () => {
    expect(packageJson.scripts?.ship).toContain("release-production.ps1");
    expect(packageJson.scripts).not.toHaveProperty("release:production");
    expect(packageJson.scripts).not.toHaveProperty("ship:production");
    expect(releaseScript).toContain("npm run lint");
    expect(releaseScript).toContain("npm test");
    expect(releaseScript).toContain("npm run build");
    expect(releaseScript).toContain("git add --all");
    expect(releaseScript).toContain("git push origin master");
  });

  it("uses the VPS release symlink and verifies PM2 production state", () => {
    expect(releaseScript).toContain('APP_ROOT="/opt/lasotinhhoa"');
    expect(releaseScript).toContain('RELEASE_DIR="$APP_ROOT/releases/$RELEASE_NAME"');
    expect(releaseScript).toContain('CURRENT_DIR="$APP_ROOT/current"');
    expect(releaseScript).toContain("pm2 start node_modules/next/dist/bin/next");
    expect(releaseScript).toContain("pm2 describe lasotinhhoa");
    expect(releaseScript).toContain("https://lasotinhhoa.vn/kien-thuc-tu-vi");
  });

  it("preserves local article assets and stops when the VPS source cannot fast-forward", () => {
    expect(releaseScript).not.toContain('rm -rf -- "$SOURCE_DIR"');
    expect(releaseScript).not.toContain("git reset --hard");
    expect(releaseScript).toContain('git merge --ff-only --no-overwrite-ignore "$EXPECTED_SHA"');
    expect(releaseScript).toContain('git archive --format=tar "$EXPECTED_SHA"');
  });

  it("keeps only the active VPS release with no rollback release", () => {
    expect(releaseScript).toContain("RELEASES_TO_KEEP=1");
    expect(releaseScript).toContain(
      "Keep only the active release; no rollback release is retained",
    );
    expect(releaseScript).toContain("cleanup_old_releases");
  });

  it("keeps CMS-uploaded article images in a persistent VPS upload directory", () => {
    expect(releaseScript).toContain('UPLOAD_DIR="$APP_ROOT/uploads/articles"');
    expect(releaseScript).toContain('mkdir -p "$UPLOAD_DIR"');
    expect(releaseScript).not.toContain('ln -sfn "$UPLOAD_DIR" "$RELEASE_DIR/public/uploads/articles"');
  });

  it("seeds the curated pSEO inventory before building the VPS release", () => {
    expect(releaseScript).toContain("npm run pseo:seed");
    expect(releaseScript.indexOf("npm run pseo:seed")).toBeLessThan(
      releaseScript.lastIndexOf("npm run build"),
    );
  });

  it("seeds interpretation rules before building the VPS release", () => {
    expect(packageJson.scripts?.["seed:interpretations"]).toContain("seed-interpretations.ts");
    expect(releaseScript).toContain("npm run seed:interpretations");
    expect(releaseScript.indexOf("npm run seed:interpretations")).toBeLessThan(
      releaseScript.lastIndexOf("npm run build"),
    );
  });

  it("documents the normal command and migration variant", () => {
    expect(releaseGuide).toContain('npm run ship -- "feat: mô tả thay đổi"');
    expect(releaseGuide).toContain('npm run ship -- "feat: cập nhật schema" -Migrate');
    expect(releaseGuide).toContain("-Migrate");
    expect(releaseGuide).toContain("git status --short");
  });
});
