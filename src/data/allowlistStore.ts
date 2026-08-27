import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export type AllowlistStatus = "created" | "quiz_running" | "under_review" | "approved" | "rejected" | "closed";
export interface AllowlistApplication {
  ticketChannelId: string; guildId: string; userId: string;
  characterName: string; characterAge: string; characterHistory: string;
  status: AllowlistStatus; reviewChannelId: string | null; reviewMessageId: string | null;
  currentQuestionOrder: number | null; currentQuestionMessageId: string | null;
}
export interface StoredQuizQuestion { order: number; question: string; timeLimit: number; answer: string | null; }

const databasePath = join(process.cwd(), "data", "ashlandbot.sqlite");
mkdirSync(dirname(databasePath), { recursive: true });
const database = new Database(databasePath);
database.pragma("journal_mode = WAL");
database.exec(`
  CREATE TABLE IF NOT EXISTS allowlist_applications (
    ticket_channel_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, user_id TEXT NOT NULL,
    character_name TEXT NOT NULL, character_age TEXT NOT NULL, character_history TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('created','quiz_running','under_review','approved','rejected','closed')),
    review_channel_id TEXT, review_message_id TEXT, rejection_reason TEXT,
    current_question_order INTEGER, current_question_message_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS allowlist_quiz_questions (
    ticket_channel_id TEXT NOT NULL REFERENCES allowlist_applications(ticket_channel_id) ON DELETE CASCADE,
    question_order INTEGER NOT NULL, question TEXT NOT NULL, time_limit INTEGER NOT NULL, answer TEXT,
    PRIMARY KEY (ticket_channel_id, question_order)
  );
`);
try { database.exec("ALTER TABLE allowlist_applications ADD COLUMN current_question_order INTEGER"); } catch {}
try { database.exec("ALTER TABLE allowlist_applications ADD COLUMN current_question_message_id TEXT"); } catch {}

function toApplication(row: any): AllowlistApplication | undefined {
  return row && { ticketChannelId: row.ticket_channel_id, guildId: row.guild_id, userId: row.user_id,
    characterName: row.character_name, characterAge: row.character_age, characterHistory: row.character_history,
    status: row.status, reviewChannelId: row.review_channel_id, reviewMessageId: row.review_message_id,
    currentQuestionOrder: row.current_question_order, currentQuestionMessageId: row.current_question_message_id };
}

export const allowlistStore = {
  create(application: Omit<AllowlistApplication, "status" | "reviewChannelId" | "reviewMessageId" | "currentQuestionOrder" | "currentQuestionMessageId">) {
    database.prepare(`INSERT INTO allowlist_applications
      (ticket_channel_id,guild_id,user_id,character_name,character_age,character_history,status)
      VALUES (@ticketChannelId,@guildId,@userId,@characterName,@characterAge,@characterHistory,'created')`).run(application);
  },
  get(ticketChannelId: string) { return toApplication(database.prepare("SELECT * FROM allowlist_applications WHERE ticket_channel_id = ?").get(ticketChannelId)); },
  getByStatus(status: AllowlistStatus) {
    return database.prepare("SELECT * FROM allowlist_applications WHERE status = ?").all(status).map(toApplication) as AllowlistApplication[];
  },
  getAnswers(ticketChannelId: string) {
    return database.prepare("SELECT question, answer FROM allowlist_quiz_questions WHERE ticket_channel_id = ? AND answer IS NOT NULL ORDER BY question_order")
      .all(ticketChannelId) as { question: string; answer: string }[];
  },
  beginOrResumeQuiz(ticketChannelId: string, questions: Omit<StoredQuizQuestion, "order" | "answer">[]) {
    const application = this.get(ticketChannelId);
    if (!application || !["created", "quiz_running"].includes(application.status)) return undefined;
    const existing = database.prepare("SELECT question_order as \"order\", question, time_limit as \"timeLimit\", answer FROM allowlist_quiz_questions WHERE ticket_channel_id = ? ORDER BY question_order").all(ticketChannelId) as StoredQuizQuestion[];
    if (existing.length) return existing;
    const transaction = database.transaction(() => {
      database.prepare("UPDATE allowlist_applications SET status = 'quiz_running', updated_at = CURRENT_TIMESTAMP WHERE ticket_channel_id = ?").run(ticketChannelId);
      const insert = database.prepare("INSERT INTO allowlist_quiz_questions (ticket_channel_id,question_order,question,time_limit) VALUES (?,?,?,?)");
      questions.forEach((question, index) => insert.run(ticketChannelId, index, question.question, question.timeLimit));
    });
    transaction();
    return database.prepare("SELECT question_order as \"order\", question, time_limit as \"timeLimit\", answer FROM allowlist_quiz_questions WHERE ticket_channel_id = ? ORDER BY question_order").all(ticketChannelId) as StoredQuizQuestion[];
  },
  saveAnswer(ticketChannelId: string, order: number, answer: string) {
    const transaction = database.transaction(() => {
      database.prepare("UPDATE allowlist_quiz_questions SET answer = ? WHERE ticket_channel_id = ? AND question_order = ?").run(answer, ticketChannelId, order);
      database.prepare("UPDATE allowlist_applications SET current_question_order = NULL, current_question_message_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE ticket_channel_id = ?").run(ticketChannelId);
    });
    transaction();
  },
  markQuestionSent(ticketChannelId: string, order: number, messageId: string) {
    database.prepare("UPDATE allowlist_applications SET current_question_order = ?, current_question_message_id = ?, updated_at = CURRENT_TIMESTAMP WHERE ticket_channel_id = ?").run(order, messageId, ticketChannelId);
  },
  markUnderReview(ticketChannelId: string, reviewChannelId: string, reviewMessageId: string) {
    database.prepare("UPDATE allowlist_applications SET status = 'under_review', review_channel_id = ?, review_message_id = ?, updated_at = CURRENT_TIMESTAMP WHERE ticket_channel_id = ?").run(reviewChannelId, reviewMessageId, ticketChannelId);
  },
  markReviewed(ticketChannelId: string, status: "approved" | "rejected") {
    database.prepare("UPDATE allowlist_applications SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE ticket_channel_id = ?").run(status, ticketChannelId);
  },
  markClosed(ticketChannelId: string) { database.prepare("UPDATE allowlist_applications SET status = 'closed', updated_at = CURRENT_TIMESTAMP WHERE ticket_channel_id = ?").run(ticketChannelId); },
};
