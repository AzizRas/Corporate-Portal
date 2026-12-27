-- Уже отправленные уведомления о запчасти вели в общий АКТ: номер заявки берём из заголовка, чтобы нажатие открывало саму заявку.
UPDATE notifications SET link = '/#/ariza/akt/' || substring(title from '^(?:Заявка|Ariza) ([0-9]+):')
 WHERE kind = 'ariza' AND link = '/#/ariza/akt' AND title ~ '^(Заявка|Ariza) [0-9]+:';
