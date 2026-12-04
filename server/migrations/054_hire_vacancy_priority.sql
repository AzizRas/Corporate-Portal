-- HR flags a vacancy as a priority: it stays at the top of «Вакансии» until the flag is taken off (null = not a priority)
ALTER TABLE hire_vacancies ADD COLUMN priority_at timestamptz;
