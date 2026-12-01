// Local preview only: fills an empty development database with clearly
// labelled demo records so every page can be reviewed with real-looking data.
// Enabled by UB_DEMO_DATA=1 in the local preview. Never used by the server.
// Idempotent: does nothing when the demo course code already exists.

const DEMO_MARK = "DEMO101";

const day = (offset, hour, minute = 0) => {
  const d = new Date();
  const monday = new Date(d);
  monday.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset);
  monday.setHours(hour, minute, 0, 0);
  return monday.toISOString();
};

export async function seedDemoData(db) {
  const exists = await db.query("SELECT 1 FROM courses WHERE code=$1", [DEMO_MARK]);
  if (exists.rows.length) return false;

  const users = Object.fromEntries(
    (await db.query("SELECT id, role FROM users")).rows.map((u) => [u.role, u.id]),
  );
  const teacher = users.teacher;
  const student = users.student;
  if (!teacher || !student) return false;

  const courses = [
    { code: DEMO_MARK, title: "Introduction to Programming (demo)" },
    { code: "DATA210", title: "Data Analysis Methods (demo)" },
    { code: "AI305", title: "Applied Machine Learning (demo)" },
  ];
  const ids = {};
  for (const c of courses) {
    const { rows } = await db.query(
      "INSERT INTO courses(code,title,teacher_id) VALUES($1,$2,$3) ON CONFLICT(code) DO NOTHING RETURNING id",
      [c.code, c.title, teacher],
    );
    const row = rows[0] ?? (await db.query("SELECT id FROM courses WHERE code=$1", [c.code])).rows[0];
    ids[c.code] = row.id;
    await db.query(
      "INSERT INTO enrollments(course_id,student_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [row.id, student],
    );
  }

  const documents = [
    [DEMO_MARK, "Week 1: variables and types", "Demo notes: integers, floats, strings and booleans. Practice: write a program that converts Celsius to Fahrenheit."],
    [DEMO_MARK, "Week 2: loops and functions", "Demo notes: for and while loops, defining functions with parameters and return values."],
    ["DATA210", "Descriptive statistics", "Demo notes: mean, median, variance and how outliers affect each measure."],
    ["AI305", "Evaluation metrics", "Demo notes: precision, recall and F1. Example: a spam filter that flags 10 messages, 8 of them correctly."],
  ];
  for (const [code, title, content] of documents)
    await db.query(
      "INSERT INTO documents(course_id,title,content,created_by) VALUES($1,$2,$3,$4)",
      [ids[code], title, content, teacher],
    );

  const publications = [
    ["Demo: Predicting course completion from LMS activity", 2024, "10.0000/demo.2024.001", "Demo Journal of Learning Analytics", "Teacher, Test; Colleague, Example"],
    ["Demo: Short-answer grading with small language models", 2025, "10.0000/demo.2025.002", "Demo Conference on Educational AI", "Teacher, Test"],
  ];
  for (const [title, year, doi, venue, authors] of publications)
    await db.query(
      "INSERT INTO publications(owner_id,title,year,doi,venue,authors,source) VALUES($1,$2,$3,$4,$5,$6,'manual') ON CONFLICT DO NOTHING",
      [teacher, title, year, doi, venue, authors],
    );

  await db.query(
    `INSERT INTO faculty_profiles(user_id,details,education,training,awards,revision)
     VALUES($1,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,1)
     ON CONFLICT(user_id) DO NOTHING`,
    [
      teacher,
      JSON.stringify({
        name_cyrillic: "Тест Преподаватель",
        name_latin: "Test Teacher",
        department: "Demo Department of Computer Science",
        position: "Lecturer",
        degree: "PhD",
        degree_field: "Computer Science",
        academic_title: "Associate Professor",
      }),
      JSON.stringify([{ level: "PhD", institution: "Demo University", specialty: "Computer Science", year: 2016, diploma_number: "DEMO-0001" }]),
      JSON.stringify([{ title: "Demo: teaching with AI workshop", organization: "Demo Academy", hours: 24, completed_at: "2025-03-01", certificate_reference: "DEMO-CERT-7" }]),
      JSON.stringify([{ title: "Demo: best teaching award", issuer: "Demo University", year: 2024, evidence_reference: "DEMO-AWARD-1" }]),
    ],
  );

  await db.query(
    "INSERT INTO student_profiles(user_id,preferred_name,phone) VALUES($1,$2,$3) ON CONFLICT(user_id) DO NOTHING",
    [student, "Demo Student", "+7 700 000 0000"],
  );

  const events = [
    [ids[DEMO_MARK], "Lecture: variables", day(0, 9), day(0, 10, 30), "Room 101", "Lecture"],
    [ids[DEMO_MARK], "Lab: functions", day(2, 14), day(2, 15, 30), "Lab 3", "Lab"],
    [ids["DATA210"], "Lecture: statistics", day(1, 11), day(1, 12, 30), "Room 205", "Lecture"],
    [ids["AI305"], "Seminar: evaluation metrics", day(3, 16), day(3, 17, 30), "Room 310", "Seminar"],
  ];
  for (const [course, title, start, end, room, type] of events)
    await db.query(
      "INSERT INTO timetable_events(course_id,title,starts_at,ends_at,room,session_type) VALUES($1,$2,$3,$4,$5,$6)",
      [course, title, start, end, room, type],
    );

  const results = [
    [ids[DEMO_MARK], "Quiz 1", 84, true],
    [ids[DEMO_MARK], "Midterm", 71, true],
    [ids["DATA210"], "Assignment 1", 92, true],
    [ids["AI305"], "Project proposal", 78, false],
  ];
  for (const [course, assessment, score, published] of results)
    await db.query(
      "INSERT INTO academic_results(course_id,student_id,assessment,score,published_at) VALUES($1,$2,$3,$4,$5)",
      [course, student, assessment, score, published ? new Date().toISOString() : null],
    );

  await db.query(
    "INSERT INTO service_requests(owner_id,service,subject,description) VALUES($1,'transcript','Demo: transcript copy','Demo draft. Not sent to any department.')",
    [student],
  );
  return true;
}
