import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { getSqliteDatabasePath } from "../config/runtimeEnvironment.js";

export type SuggestionStatus = "processing" | "published" | "failed";
export type SuggestionVoteType = "agree" | "disagree";

export interface Suggestion {
  id: number;
  guildId: string;
  channelId: string;
  sourceMessageId: string;
  messageId: string | null;
  threadId: string | null;
  threadNoticeMessageId: string | null;
  authorId: string;
  authorDisplayName: string;
  content: string;
  status: SuggestionStatus;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SuggestionVote {
  suggestionId: number;
  userId: string;
  vote: SuggestionVoteType;
  createdAt: string;
  updatedAt: string;
}

export interface SuggestionVoteCounts {
  agree: number;
  disagree: number;
  total: number;
}

export interface SuggestionResetResult {
  suggestionsDeleted: number;
  votesDeleted: number;
}

export interface CreateSuggestionInput {
  guildId: string;
  channelId: string;
  sourceMessageId: string;
  authorId: string;
  authorDisplayName: string;
  content: string;
}

export interface CreateOrGetSuggestionResult {
  suggestion: Suggestion;
  created: boolean;
}

interface SuggestionRow {
  id: number;
  guild_id: string;
  channel_id: string;
  source_message_id: string;
  message_id: string | null;
  thread_id: string | null;
  thread_notice_message_id: string | null;
  author_id: string;
  author_display_name: string;
  content: string;
  status: SuggestionStatus;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

interface SuggestionVoteRow {
  suggestion_id: number;
  user_id: string;
  vote: SuggestionVoteType;
  created_at: string;
  updated_at: string;
}

interface SuggestionVoteCountsRow {
  agree: number;
  disagree: number;
  total: number;
}

const databasePath = getSqliteDatabasePath();
mkdirSync(dirname(databasePath), { recursive: true });

const database = new Database(databasePath);
database.pragma("journal_mode = WAL");
database.pragma("foreign_keys = ON");
database.exec(`
  CREATE TABLE IF NOT EXISTS suggestions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    source_message_id TEXT NOT NULL UNIQUE,
    message_id TEXT UNIQUE,
    thread_id TEXT UNIQUE,
    thread_notice_message_id TEXT,
    author_id TEXT NOT NULL,
    author_display_name TEXT NOT NULL,
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'processing'
      CHECK(status IN ('processing', 'published', 'failed')),
    last_error TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_suggestions_status
    ON suggestions (status);

  CREATE TABLE IF NOT EXISTS suggestion_votes (
    suggestion_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    vote TEXT NOT NULL CHECK(vote IN ('agree', 'disagree')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (suggestion_id, user_id),
    FOREIGN KEY (suggestion_id) REFERENCES suggestions(id) ON DELETE CASCADE
  );
`);

function toSuggestion(row: SuggestionRow | undefined): Suggestion | undefined {
  if (!row) {
    return undefined;
  }

  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    sourceMessageId: row.source_message_id,
    messageId: row.message_id,
    threadId: row.thread_id,
    threadNoticeMessageId: row.thread_notice_message_id,
    authorId: row.author_id,
    authorDisplayName: row.author_display_name,
    content: row.content,
    status: row.status,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSuggestionVote(row: SuggestionVoteRow | undefined): SuggestionVote | undefined {
  if (!row) {
    return undefined;
  }

  return {
    suggestionId: row.suggestion_id,
    userId: row.user_id,
    vote: row.vote,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const suggestionColumns = `
  id, guild_id, channel_id, source_message_id, message_id, thread_id,
  thread_notice_message_id, author_id, author_display_name, content,
  status, last_error, created_at, updated_at
`;

const getSuggestionByIdStatement = database.prepare<[number], SuggestionRow>(`
  SELECT ${suggestionColumns}
  FROM suggestions
  WHERE id = ?
`);

const getSuggestionByMessageIdStatement = database.prepare<[string], SuggestionRow>(`
  SELECT ${suggestionColumns}
  FROM suggestions
  WHERE message_id = ?
`);

const getSuggestionBySourceMessageIdStatement = database.prepare<[string], SuggestionRow>(`
  SELECT ${suggestionColumns}
  FROM suggestions
  WHERE source_message_id = ?
`);

const insertSuggestionStatement = database.prepare<CreateSuggestionInput>(`
  INSERT INTO suggestions (
    guild_id,
    channel_id,
    source_message_id,
    author_id,
    author_display_name,
    content
  ) VALUES (
    @guildId,
    @channelId,
    @sourceMessageId,
    @authorId,
    @authorDisplayName,
    @content
  )
`);

const updateMessageIdStatement = database.prepare<[string, number]>(`
  UPDATE suggestions
  SET message_id = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);

const updateThreadIdStatement = database.prepare<[string, number]>(`
  UPDATE suggestions
  SET thread_id = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);

const updateThreadNoticeMessageIdStatement = database.prepare<[string, number]>(`
  UPDATE suggestions
  SET thread_notice_message_id = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);

const markPublishedStatement = database.prepare<[number]>(`
  UPDATE suggestions
  SET status = 'published', last_error = NULL, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);

const markFailedStatement = database.prepare<[string, number]>(`
  UPDATE suggestions
  SET status = 'failed', last_error = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);

const getIncompleteSuggestionsStatement = database.prepare<[], SuggestionRow>(`
  SELECT ${suggestionColumns}
  FROM suggestions
  WHERE status = 'processing'
     OR message_id IS NULL
     OR thread_id IS NULL
     OR thread_notice_message_id IS NULL
  ORDER BY id ASC
`);

const upsertVoteStatement = database.prepare<[number, string, SuggestionVoteType]>(`
  INSERT INTO suggestion_votes (suggestion_id, user_id, vote)
  VALUES (?, ?, ?)
  ON CONFLICT (suggestion_id, user_id) DO UPDATE SET
    vote = excluded.vote,
    updated_at = CURRENT_TIMESTAMP
  WHERE suggestion_votes.vote <> excluded.vote
`);

const deleteVoteStatement = database.prepare<[number, string]>(`
  DELETE FROM suggestion_votes
  WHERE suggestion_id = ? AND user_id = ?
`);

const deleteAllVotesStatement = database.prepare(`
  DELETE FROM suggestion_votes
`);

const deleteAllSuggestionsStatement = database.prepare(`
  DELETE FROM suggestions
`);

const resetSuggestionSequenceStatement = database.prepare(`
  DELETE FROM sqlite_sequence
  WHERE name = 'suggestions'
`);

const getVoteStatement = database.prepare<[number, string], SuggestionVoteRow>(`
  SELECT suggestion_id, user_id, vote, created_at, updated_at
  FROM suggestion_votes
  WHERE suggestion_id = ? AND user_id = ?
`);

const getVoteCountsStatement = database.prepare<[number], SuggestionVoteCountsRow>(`
  SELECT
    COALESCE(SUM(CASE WHEN vote = 'agree' THEN 1 ELSE 0 END), 0) AS agree,
    COALESCE(SUM(CASE WHEN vote = 'disagree' THEN 1 ELSE 0 END), 0) AS disagree,
    COUNT(*) AS total
  FROM suggestion_votes
  WHERE suggestion_id = ?
`);

function requireSuggestion(id: number): Suggestion {
  const suggestion = toSuggestion(getSuggestionByIdStatement.get(id));

  if (!suggestion) {
    throw new Error(`Suggestion ${id} was not found after a successful write.`);
  }

  return suggestion;
}

function readVoteCounts(suggestionId: number): SuggestionVoteCounts {
  const row = getVoteCountsStatement.get(suggestionId);

  return {
    agree: row?.agree ?? 0,
    disagree: row?.disagree ?? 0,
    total: row?.total ?? 0,
  };
}

const createOrGetSuggestionTransaction = database.transaction(
  (input: CreateSuggestionInput): CreateOrGetSuggestionResult => {
    const existing = toSuggestion(
      getSuggestionBySourceMessageIdStatement.get(input.sourceMessageId),
    );

    if (existing) {
      return { suggestion: existing, created: false };
    }

    const result = insertSuggestionStatement.run(input);
    const id = Number(result.lastInsertRowid);

    return { suggestion: requireSuggestion(id), created: true };
  },
);

const recordVoteTransaction = database.transaction(
  (suggestionId: number, userId: string, vote: SuggestionVoteType): SuggestionVoteCounts => {
    upsertVoteStatement.run(suggestionId, userId, vote);
    return readVoteCounts(suggestionId);
  },
);

const removeVoteTransaction = database.transaction(
  (suggestionId: number, userId: string): SuggestionVoteCounts => {
    deleteVoteStatement.run(suggestionId, userId);
    return readVoteCounts(suggestionId);
  },
);

const resetAllTransaction = database.transaction((): SuggestionResetResult => {
  const votesDeleted = deleteAllVotesStatement.run().changes;
  const suggestionsDeleted = deleteAllSuggestionsStatement.run().changes;
  resetSuggestionSequenceStatement.run();

  return { suggestionsDeleted, votesDeleted };
});

export const suggestionStore = {
  createOrGet(input: CreateSuggestionInput): Suggestion {
    return createOrGetSuggestionTransaction.immediate(input).suggestion;
  },

  createOrGetWithResult(input: CreateSuggestionInput): CreateOrGetSuggestionResult {
    return createOrGetSuggestionTransaction.immediate(input);
  },

  getById(id: number): Suggestion | undefined {
    return toSuggestion(getSuggestionByIdStatement.get(id));
  },

  getByMessageId(messageId: string): Suggestion | undefined {
    return toSuggestion(getSuggestionByMessageIdStatement.get(messageId));
  },

  updateMessageId(id: number, messageId: string): Suggestion | undefined {
    const result = updateMessageIdStatement.run(messageId, id);
    return result.changes > 0 ? requireSuggestion(id) : undefined;
  },

  updateThreadId(id: number, threadId: string): Suggestion | undefined {
    const result = updateThreadIdStatement.run(threadId, id);
    return result.changes > 0 ? requireSuggestion(id) : undefined;
  },

  updateThreadNoticeMessageId(
    id: number,
    threadNoticeMessageId: string,
  ): Suggestion | undefined {
    const result = updateThreadNoticeMessageIdStatement.run(threadNoticeMessageId, id);
    return result.changes > 0 ? requireSuggestion(id) : undefined;
  },

  markPublished(id: number): Suggestion | undefined {
    const result = markPublishedStatement.run(id);
    return result.changes > 0 ? requireSuggestion(id) : undefined;
  },

  markFailed(id: number, error: string): Suggestion | undefined {
    const result = markFailedStatement.run(error, id);
    return result.changes > 0 ? requireSuggestion(id) : undefined;
  },

  getIncomplete(): Suggestion[] {
    return getIncompleteSuggestionsStatement.all().map((row) => requireSuggestion(row.id));
  },

  recordVote(
    suggestionId: number,
    userId: string,
    vote: SuggestionVoteType,
  ): SuggestionVoteCounts {
    return recordVoteTransaction.immediate(suggestionId, userId, vote);
  },

  removeVote(suggestionId: number, userId: string): SuggestionVoteCounts {
    return removeVoteTransaction.immediate(suggestionId, userId);
  },

  getUserVote(suggestionId: number, userId: string): SuggestionVote | undefined {
    return toSuggestionVote(getVoteStatement.get(suggestionId, userId));
  },

  getVoteCounts(suggestionId: number): SuggestionVoteCounts {
    return readVoteCounts(suggestionId);
  },

  resetAll(): SuggestionResetResult {
    return resetAllTransaction.immediate();
  },
};
