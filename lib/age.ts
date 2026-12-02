/** Idade completa em anos para uma data ISO (yyyy-mm-dd), na data de referência. */
export function ageOn(birthDate: string, today: Date = new Date()): number {
  const [y, m, d] = birthDate.split("-").map(Number);
  if (!y || !m || !d) return Number.NaN;
  let age = today.getFullYear() - y;
  const beforeBirthday = today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d);
  if (beforeBirthday) age -= 1;
  return age;
}

export function isAdult(birthDate: string, today: Date = new Date()): boolean {
  const age = ageOn(birthDate, today);
  return Number.isFinite(age) && age >= 18 && age < 120;
}
