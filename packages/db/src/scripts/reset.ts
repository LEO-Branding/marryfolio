import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
if (process.env.NODE_ENV === "production") throw new Error("db:reset is forbidden in production");

const host = new URL(url).hostname;
const allowedHosts = ["localhost", "127.0.0.1"];
if (!allowedHosts.includes(host) && process.env.DB_RESET_FORCE !== "1") {
  throw new Error(
    `db:reset refused: host "${host}" is not local (allowed: ${allowedHosts.join(", ")}). ` +
      "Set DB_RESET_FORCE=1 to override if you really mean to reset a remote database.",
  );
}

const sql = postgres(url, { max: 1 });
await sql`drop schema if exists public cascade`;
await sql`drop schema if exists drizzle cascade`;
await sql`create schema public`;
console.log("database reset — run db:migrate next");
await sql.end();
