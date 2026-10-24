import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { getSqliteDatabasePath } from "../config/runtimeEnvironment.js";

export interface StaffRankingEntry {
  staffUserId: string;
  closedTickets: number;
}

const databasePath = getSqliteDatabasePath();
mkdirSync(dirname(databasePath), { recursive: true });

const database = new Database(databasePath);
database.pragma("journal_mode = WAL");
database.exec(`
  CREATE TABLE IF NOT EXISTS ticket_closures (
    ticket_channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    staff_user_id TEXT NOT NULL,
    ticket_type TEXT NOT NULL,
    ticket_created_at TEXT,
    closed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_ticket_closures_guild_staff
    ON ticket_closures (guild_id, staff_user_id, closed_at);
`);

export const ticketRankingStore = {
  recordClosure(data: {
    ticketChannelId: string;
    guildId: string;
    staffUserId: string;
    ticketType: string;
    ticketCreatedAt: string | null;
  }) {
    database.prepare(`INSERT OR IGNORE INTO ticket_closures
      (ticket_channel_id, guild_id, staff_user_id, ticket_type, ticket_created_at)
      VALUES (@ticketChannelId, @guildId, @staffUserId, @ticketType, @ticketCreatedAt)`).run(data);
  },

  getRanking(guildId: string, limit: number): StaffRankingEntry[] {
    return database.prepare(`
      SELECT staff_user_id AS staffUserId, COUNT(*) AS closedTickets
      FROM ticket_closures
      WHERE guild_id = ?
      GROUP BY staff_user_id
      ORDER BY closedTickets DESC, MIN(closed_at) ASC, staff_user_id ASC
      LIMIT ?
    `).all(guildId, limit) as StaffRankingEntry[];
  },

  countClosures(staffUserId?: string): number {
    const statement = staffUserId
      ? database.prepare("SELECT COUNT(*) AS total FROM ticket_closures WHERE staff_user_id = ?")
      : database.prepare("SELECT COUNT(*) AS total FROM ticket_closures");
    const result = staffUserId ? statement.get(staffUserId) : statement.get();
    return (result as { total: number }).total;
  },

  resetRanking(staffUserId?: string): number {
    const statement = staffUserId
      ? database.prepare("DELETE FROM ticket_closures WHERE staff_user_id = ?")
      : database.prepare("DELETE FROM ticket_closures");
    return (staffUserId ? statement.run(staffUserId) : statement.run()).changes;
  },
};
