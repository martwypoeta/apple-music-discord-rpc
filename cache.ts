import { DatabaseSync } from "node:sqlite";

export class Cache {
  #database: DatabaseSync;

  constructor(path: string) {
    this.#database = new DatabaseSync(path);
    this.#database.exec("CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  }

  get<T>(key: readonly string[]): { value: T | null } {
    const entry = this.#database.prepare("SELECT value FROM cache WHERE key = ?").get(JSON.stringify(key));
    return { value: entry ? JSON.parse(String(entry.value)) : null };
  }

  set<T>(key: readonly string[], value: T): void {
    this.#database.prepare("INSERT OR REPLACE INTO cache (key, value) VALUES (?, ?)")
      .run(JSON.stringify(key), JSON.stringify(value));
  }

  close(): void {
    this.#database.close();
  }
}
