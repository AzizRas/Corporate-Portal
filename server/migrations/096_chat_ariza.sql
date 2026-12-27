-- Заявка, которой поделились в чате: карточка не хранит данных, их каждый раз отдаёт сервер по номеру (GET /api/chat/message/:id/ariza).
ALTER TABLE chat_messages ADD COLUMN ariza_id bigint;
