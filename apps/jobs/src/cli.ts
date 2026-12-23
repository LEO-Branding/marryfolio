import { main } from "./main.js";

process.exitCode = await main(process.argv.slice(2));
// Open keep-alive sockets (Telegram fetch) must not hold a cron job open.
process.exit(process.exitCode);
