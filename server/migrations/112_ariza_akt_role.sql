-- Роль «Наблюдатель АКТ» (akt), как в дашборде заявок: видит только АКТ по всем регионам и брендам и ставит в нём статусы.
ALTER TABLE arizalar.access DROP CONSTRAINT access_role_check,
  ADD CONSTRAINT access_role_check CHECK (role IN ('admin','senior','supervisor','operator','manager','brand','akt'));
