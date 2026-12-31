// Excel со списком «Кадров»: ровно те строки и в том порядке, что на экране (вкладка, фильтры, сортировка или выделение).
// Паспорта, даты рождения и зарплаты в файл не попадают.
import type { FastifyInstance } from 'fastify';
import ExcelJS from 'exceljs';
import { audit, requireRole } from '../auth.js';
import { q } from '../db.js';
import { orgNodes, pathName } from '../org-core.js';

const ROLE_RU: Record<string, string> = { employee: 'Сотрудник', newbie: 'Новичок', senior: 'Старший оператор', mentor: 'Наставник', manager: 'Руководитель группы', head: 'Руководитель отдела', hr: 'HR',
  recruiter: 'Рекрутер', accountant: 'Бухгалтерия', editor: 'Редактор базы знаний', break_control: 'Контролёр перерывов', call_quality: 'Контролёр качества звонков', admin: 'Администратор' };
const STATE: Record<string, string> = { intern: 'стажёр', retraining: 'повторное обучение', staff: 'штат', dismissed: 'уволен' };
const HEAD: [string, number][] = [['Табельный', 12], ['ФИО', 38], ['Логин', 24], ['Должность', 28], ['Подразделение', 40], ['Руководитель', 32], ['Статус', 20], ['Роли', 32], ['Телефон', 20],
  ['Принят', 12], ['Испытательный срок до', 22], ['Смена', 14], ['Уволен', 12], ['Причина увольнения', 32]];

export async function usersExportRoutes(app: FastifyInstance) {
  app.post('/api/admin/users/export.xlsx', { preHandler: requireRole('admin') }, async (req, reply) => {
    const raw = (req.body as any)?.ids;
    const ids = Array.isArray(raw) ? [...new Set(raw.map(Number).filter((x) => Number.isInteger(x) && x > 0 && x <= 2147483647))] : [];
    if (!ids.length || ids.length > 10000) return reply.code(400).send({ error: 'invalid' });
    const all = await orgNodes();
    const rows = (await q(
      `SELECT u.tab_number,u.name,u.login,u.position,u.node_id,m.name AS manager,u.active,u.is_system,u.employment,u.phone,u.dismiss_reason,
              to_char(u.hired_at,'DD.MM.YYYY') AS hired,to_char(u.dismissed_at AT TIME ZONE 'Asia/Tashkent','DD.MM.YYYY') AS dismissed,
              to_char(u.shift_start,'HH24:MI')||'–'||to_char(u.shift_end,'HH24:MI') AS shift,
              (SELECT to_char(p.ends_on,'DD.MM.YYYY') FROM probations p WHERE p.user_id=u.id AND p.status IN ('active','extended')) AS probation,
              COALESCE((SELECT array_agg(role ORDER BY role) FROM user_roles WHERE user_id=u.id),'{}') AS roles
         FROM users u LEFT JOIN users m ON m.id=u.manager_id WHERE u.id = ANY($1::int[]) ORDER BY array_position($1::int[],u.id)`, [ids])).rows;
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Сотрудники', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = HEAD.map(([header, width]) => ({ header, width }));
    ws.getRow(1).font = { bold: true };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: HEAD.length } };
    for (const r of rows) {
      ws.addRow([r.tab_number ?? '', r.name, r.login, r.position, r.node_id ? pathName(all, r.node_id) : '', r.manager ?? '',
        r.is_system ? (r.active ? 'служебная' : 'служебная, отключена') : r.active ? STATE[r.employment] ?? r.employment : 'уволен',
        r.roles.map((x: string) => ROLE_RU[x] ?? x).join(', '), r.phone ?? '', r.hired ?? '', r.active ? r.probation ?? '' : '', r.is_system || !r.active ? '' : r.shift ?? '',
        r.active ? '' : r.dismissed ?? '', r.active ? '' : r.dismiss_reason ?? '']);
    }
    await audit(req, 'users_export', null as any, { count: rows.length });
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', 'attachment; filename="employees.xlsx"');
    return reply.send(Buffer.from(await wb.xlsx.writeBuffer()));
  });
}
