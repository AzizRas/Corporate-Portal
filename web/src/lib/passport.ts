/** Сообщения об ошибках паспортных данных (коды сервера — server/src/passport.ts). */
export const passportError = (code: string, uz: boolean): string | undefined => {
  const m: Record<string, [string, string]> = {
    invalid_passport: ['Паспорт: две латинские буквы и 7 цифр, например AA1234567', 'Pasport: ikkita lotin harfi va 7 ta raqam, masalan AA1234567'],
    invalid_pinfl: ['ПИНФЛ — ровно 14 цифр', 'JShShIR — aniq 14 ta raqam'],
    invalid_passport_date: ['Проверьте даты паспорта', 'Pasport sanalarini tekshiring'],
    pinfl_taken: ['Такой ПИНФЛ уже есть у другого сотрудника', 'Bunday JShShIR boshqa xodimda bor'],
  };
  return m[code]?.[uz ? 1 : 0];
};
