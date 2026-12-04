-- «Когда нужен сотрудник» from a head's request becomes the vacancy's target date (shown to HR as days left).
ALTER TABLE hire_vacancies ADD COLUMN needed_by date;
