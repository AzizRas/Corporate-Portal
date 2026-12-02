CREATE TABLE chat_message_reads (
  message_id int NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX chat_message_reads_user_time_idx ON chat_message_reads(user_id, read_at DESC);
