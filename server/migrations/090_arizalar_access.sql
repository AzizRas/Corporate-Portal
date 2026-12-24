-- Заявки (бывший отдельный дашборд): справочники и доступ сотрудника. Роль в заявках хранится отдельно от ролей портала:
-- «manager» портала — супервайзер, а «manager» в заявках — региональный менеджер.
CREATE SCHEMA arizalar;

CREATE TABLE arizalar.brands (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true
);
-- за регион отвечает один человек; у человека регионов может быть несколько
CREATE TABLE arizalar.regions (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  user_id int REFERENCES users(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX regions_user_idx ON arizalar.regions(user_id);

CREATE TABLE arizalar.access (
  user_id int PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin','senior','supervisor','operator','manager','brand')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE arizalar.user_brands (
  user_id int NOT NULL REFERENCES arizalar.access(user_id) ON DELETE CASCADE,
  brand_id int NOT NULL REFERENCES arizalar.brands(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, brand_id)
);
-- внутренний номер оператора в телефонии бренда
CREATE TABLE arizalar.user_lines (
  user_id int NOT NULL REFERENCES arizalar.access(user_id) ON DELETE CASCADE,
  brand_id int NOT NULL REFERENCES arizalar.brands(id) ON DELETE CASCADE,
  ext text NOT NULL,
  PRIMARY KEY (user_id, brand_id),
  UNIQUE (brand_id, ext)
);

-- названия те же, что в дашборде: по ним сойдутся данные при переносе
INSERT INTO arizalar.regions(name) VALUES ('Toshkent shahri'),('Toshkent viloyati'),('Andijon'),('Buxoro'),('Farg‘ona'),('Jizzax'),('Namangan'),
  ('Navoiy'),('Qashqadaryo'),('Qoraqalpog‘iston'),('Samarqand'),('Sirdaryo'),('Surxondaryo'),('Xorazm');
INSERT INTO arizalar.brands(name) VALUES ('7Tech'),('Ziffler'),('Immer'),('Rulls'),('Hisense'),('TCL'),('Everal'),('MoonX');
