-- Переходный период: дашборд и портал работают вместе (server/src/arizalar/bridge.ts).
-- Последнее согласованное состояние строки на каждой стороне: по нему видно, где её изменили.
CREATE TABLE arizalar.bridge_base (
  tbl text NOT NULL,
  id int NOT NULL,
  d jsonb NOT NULL,   -- в дашборде
  p jsonb NOT NULL,   -- в портале
  PRIMARY KEY (tbl, id)
);
