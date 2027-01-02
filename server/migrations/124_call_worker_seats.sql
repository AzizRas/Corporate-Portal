-- Компьютер для звонков стоит на столе из плана залов (break_seats), а не закреплён за человеком: сотрудник пересел — компьютер остался.
ALTER TABLE call_workers ADD COLUMN seat_id int REFERENCES break_seats(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX call_workers_seat ON call_workers(seat_id) WHERE revoked_at IS NULL;
-- единственный уже подключённый компьютер: зал 1, место 2
UPDATE call_workers SET name='Зал 1, место 2', seat_id=(SELECT id FROM break_seats WHERE room=1 AND no=2)
WHERE id=(SELECT min(id) FROM call_workers WHERE name='zal 1, 2 kompyuter' AND revoked_at IS NULL);
