// Кому назначен курс — коротко, для списка курсов и обзора обучения.
export const audText = (c: any) => {
    if (c.is_default) return 'все новые стажёры';
    const a = c.audience ?? {}, parts: string[] = [];
    if (a.all) parts.push('все сотрудники');
    if (a.interns) parts.push('новые стажёры');
    if (a.nodes?.length) parts.push(`подразделений: ${a.nodes.length}`);
    if (a.positions?.length) parts.push(a.positions.slice(0, 2).join(', ') + (a.positions.length > 2 ? '…' : ''));
    if (a.roles?.length) parts.push(`ролей: ${a.roles.length}`);
    if (a.users?.length) parts.push(`людей: ${a.users.length}`);
    return parts.join(' · ') || 'аудитория не выбрана';
  };
