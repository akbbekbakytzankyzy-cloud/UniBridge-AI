// Local preview only: fills an empty development database with the faculty
// profile of Gulnara Abitova (Associate Professor, School of Intelligent Systems).
// Enabled by UB_DEMO_DATA=1 in the local preview. Never used by the server.
// Only information supplied by the faculty member is stored. Courses, timetable,
// grades, publications and documents are left empty until real records are entered.
// Idempotent: does nothing when the faculty profile already exists.

export async function seedDemoData(db) {
  const users = Object.fromEntries(
    (await db.query("SELECT id, role FROM users")).rows.map((u) => [u.role, u.id]),
  );
  const teacher = users.teacher;
  if (!teacher) return false;

  const exists = await db.query("SELECT 1 FROM faculty_profiles WHERE user_id=$1", [teacher]);
  if (exists.rows.length) return false;

  await db.query("UPDATE users SET name=$2 WHERE id=$1", [teacher, "Абитова Гульнара Аскеровна"]);

  await db.query(
    `INSERT INTO faculty_profiles(user_id,details,education,training,awards,revision)
     VALUES($1,$2::jsonb,'[]'::jsonb,'[]'::jsonb,'[]'::jsonb,1)
     ON CONFLICT(user_id) DO NOTHING`,
    [
      teacher,
      JSON.stringify({
        name_cyrillic: "Абитова Гульнара Аскеровна",
        name_latin: "Abitova Gulnara",
        department: "School of Intelligent Systems / Школа интеллектуальных систем",
        position: "Ассоциированный профессор",
        degree: "PhD",
        academic_title: "Associate Professor (docent)",
      }),
    ],
  );

  return true;
}
