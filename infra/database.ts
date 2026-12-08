import * as Cloudflare from "@alchemy.run/cloudflare";
import * as RemovalPolicy from "alchemy/RemovalPolicy";

export const Database = Cloudflare.D1.Database("Outwit", {
  migrations: "./packages/api/migrations",
  importFiles: ["./packages/api/seed/seed.sql"],
}).pipe(RemovalPolicy.retain());
