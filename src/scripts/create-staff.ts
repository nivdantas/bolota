import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { openStore } from "../database/databaseInit.js";
import { InputError } from "../database/catalogue.js";
import { createStaffAccount } from "../staff/auth.js";

async function readPassword(): Promise<string | undefined> {
  if (process.env.STAFF_PASSWORD !== undefined) return process.env.STAFF_PASSWORD;
  const terminal = process.stdin.isTTY || false;
  if (terminal) process.stderr.write("Password (hidden): ");
  const hiddenOutput = terminal ? new Writable({ write(_chunk, _encoding, done) { done(); } }) : undefined;
  const input = createInterface({ input: process.stdin, output: hiddenOutput, terminal, crlfDelay: Infinity });
  try {
    for await (const line of input) return line;
  } finally {
    input.close();
    if (terminal) process.stderr.write("\n");
  }
}

const [email, name, role, ...extra] = process.argv.slice(2);
if (!email || !name || !role || extra.length) {
  console.error('Usage: bun run staff:create <email> "<name>" <owner|attendant|vet>');
  process.exitCode = 1;
} else {
  try {
    const password = await readPassword();
    const store = openStore({ path: process.env.DATABASE_PATH || undefined, csvPath: process.env.CSV_PATH || "dados_produtos.csv" });
    try {
      const user = await createStaffAccount(store, { email, name, role, password });
      console.log("Created Bolota staff account for " + user.email);
    } finally {
      store.close();
    }
  } catch (error) {
    const reasons: Record<string, string> = {
      invalid_password: "Choose a password of at least 12 characters and no more than 72 UTF-8 bytes.",
      invalid_account: "Provide a valid email address, name, and staff role.",
      email_taken: "This email address already has a staff account.",
    };
    console.error(error instanceof InputError ? reasons[error.code] ?? "Invalid staff account." : "Could not create staff account.");
    process.exitCode = 1;
  }
}
