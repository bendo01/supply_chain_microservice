// Creates the SQLite database and loads sample data. Use --fresh to start over.
import fs from "fs";
import path from "path";
import dotenv from "dotenv";

dotenv.config({ quiet: true });

async function main(): Promise<void> {
  const root = path.resolve(__dirname, "..");
  const file = path.resolve(root, process.env.DB_PATH || "database/commodity.sqlite");
  if (process.argv.includes("--fresh")) {
    fs.rmSync(file, { force: true });
    fs.rmSync(`${file}-wal`, { force: true });
    fs.rmSync(`${file}-shm`, { force: true });
  }
  const isNew = !fs.existsSync(file);

  const { raw } = await import("../config/database.js");
  raw.exec(fs.readFileSync(path.join(root, "database/schema.sql"), "utf8"));
  if (isNew) {
    raw.exec(fs.readFileSync(path.join(root, "database/seed.sql"), "utf8"));
  }
  console.log(`${isNew ? "Created and seeded" : "Schema checked for"} ${file}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
