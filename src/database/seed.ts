import { SQL } from 'bun';
import { drizzle } from 'drizzle-orm/bun-sql';
import * as schema from './schema';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://sinigan:sinigan_secret@localhost:5432/sinigan';

async function seed() {
  const client = new SQL(databaseUrl);
  const db = drizzle(client, { schema });

  const studentPass = await Bun.password.hash('password123', {
    algorithm: 'argon2id',
  });
  const adminPass = await Bun.password.hash('admin123', {
    algorithm: 'argon2id',
  });

  await db
    .insert(schema.users)
    .values([
      {
        id: 'user-raka',
        name: 'Raka Pratama',
        identityNumber: '103022400032',
        email: 'raka.pratama@student.telkomuniversity.ac.id',
        passwordHash: studentPass,
        role: 'student',
        program: 'S1 Software Engineering',
      },
      {
        id: 'user-siti',
        name: 'Siti Nurhaliza',
        identityNumber: '103022400085',
        email: 'siti.nurhaliza@student.telkomuniversity.ac.id',
        passwordHash: studentPass,
        role: 'student',
        program: 'S1 Software Engineering',
      },
      {
        id: 'user-fajar',
        name: 'Fajar Hidayat',
        identityNumber: '103022400096',
        email: 'fajar.hidayat@student.telkomuniversity.ac.id',
        passwordHash: studentPass,
        role: 'student',
        program: 'S1 Software Engineering',
      },
      {
        id: 'user-admin',
        name: 'Administrator SINI-GAN',
        identityNumber: '198704032015',
        email: 'admin@telkomuniversity.ac.id',
        passwordHash: adminPass,
        role: 'admin',
        unit: 'Facilities & Infrastructure Bureau',
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(schema.rooms)
    .values([
      {
        id: 'room-tult-0701',
        name: 'TULT-0701',
        building: 'TULT Building',
        floor: 7,
        capacity: 40,
        facilities: [
          'HD Projector',
          'AC',
          'Whiteboard',
          'Wi-Fi Eduroam',
          'Power Outlet per Desk',
        ],
        imageUrl:
          'https://images.unsplash.com/photo-1580582932707-520aed937b7b?auto=format&fit=crop&w=800&q=80',
        isActive: true,
        targetLayout: 'Standard',
        description:
          'A regular air-conditioned theory classroom with good natural light, suitable for lectures and group study.',
        locationNotes: 'West Wing, near the floor 7 emergency stairs',
        latitude: -6.96935,
        longitude: 107.62814,
      },
      {
        id: 'room-tult-1102',
        name: 'TULT-1102',
        building: 'TULT Building',
        floor: 11,
        capacity: 45,
        facilities: [
          'Dual Projector',
          'Sound System',
          'AC',
          'Whiteboard',
          'Wi-Fi Eduroam',
        ],
        imageUrl:
          'https://images.unsplash.com/photo-1517245386807-bb43f82c33c4?auto=format&fit=crop&w=800&q=80',
        isActive: true,
        targetLayout: 'Standard',
        description:
          'A mid-capacity classroom with an integrated audio system, ideal for large project presentations and workshops.',
        locationNotes: 'North Wing, right in front of the main elevator',
        latitude: -6.9694,
        longitude: 107.6282,
      },
      {
        id: 'room-ku3-0301',
        name: 'KU3.03.01',
        building: 'Tokong Nanas Building (KU3)',
        floor: 3,
        capacity: 50,
        facilities: [
          '65-inch Smart TV',
          'Projector',
          'AC',
          'Glass Whiteboard',
          'Wi-Fi Eduroam',
        ],
        imageUrl:
          'https://images.unsplash.com/photo-1524178232363-1fb2b075b655?auto=format&fit=crop&w=800&q=80',
        isActive: true,
        targetLayout: 'Standard',
        description:
          'An interactive lecture room with a Smart TV and a modern glass whiteboard for easy material visualization.',
        locationNotes: 'Floor 3 central corridor',
        latitude: -6.97305,
        longitude: 107.63052,
      },
      {
        id: 'room-fif-lab-multi',
        name: 'Lab Multimedia FIF',
        building: 'Panambulai Building (FIF)',
        floor: 2,
        capacity: 35,
        facilities: [
          '35 PC Workstations',
          'Gigabit LAN',
          'AC',
          'Projector',
          'Studio Headsets',
        ],
        imageUrl:
          'https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=800&q=80',
        isActive: true,
        targetLayout: 'Standard',
        description:
          'A high-spec computer laboratory for graphics, game development, and image processing labs.',
        locationNotes: 'Panambulai Building floor 2, next to the AI Lab',
        latitude: -6.97421,
        longitude: 107.63175,
      },
      {
        id: 'room-aula-ku3',
        name: 'Aula Tokong Nanas',
        building: 'Tokong Nanas Building (KU3)',
        floor: 1,
        capacity: 120,
        facilities: [
          'Main Stage',
          'Premium Sound System',
          'Videotron / Giant Projector',
          'Central AC',
          'Wireless Mic',
        ],
        imageUrl:
          'https://images.unsplash.com/photo-1505373877841-8d25f7d46678?auto=format&fit=crop&w=800&q=80',
        isActive: true,
        targetLayout: 'Standard',
        description:
          'A large multi-purpose hall for national seminars, guest lectures, student organization meetings, and graduation sessions.',
        locationNotes: 'Main lobby of the Tokong Nanas Building, floor 1',
        latitude: -6.9731,
        longitude: 107.63048,
      },
      {
        id: 'room-sc-hima',
        name: 'Ruang Rapat HIMA RPL',
        building: 'Student Center Building',
        floor: 2,
        capacity: 20,
        facilities: [
          'Round Meeting Table',
          'Smart Monitor',
          'AC',
          'Whiteboard',
          'Water Dispenser',
        ],
        imageUrl:
          'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=800&q=80',
        isActive: true,
        targetLayout: 'Discussion',
        description:
          'A collaborative meeting room with a round-table layout for committee coordination, student council meetings, and team consultations.',
        locationNotes: 'SC Building floor 2, student council secretariat block',
        latitude: -6.97512,
        longitude: 107.6296,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(schema.regularSchedules)
    .values([
      {
        id: 'sched-001',
        roomId: 'room-tult-0701',
        courseCode: 'SE4803',
        courseName: 'Mobile Application Programming',
        lecturerName: 'Dr. Budi Santoso, M.Kom.',
        classGroup: 'SE-48-03',
        dayOfWeek: 1,
        startTime: '07:30',
        endTime: '10:30',
        semester: 'Even Semester 2024/2025',
        isActive: true,
      },
      {
        id: 'sched-002',
        roomId: 'room-tult-1102',
        courseCode: 'SE4802',
        courseName: 'Software Construction & Testing',
        lecturerName: 'Siti Nurhaliza, S.T., M.T.',
        classGroup: 'SE-48-01',
        dayOfWeek: 2,
        startTime: '09:30',
        endTime: '12:30',
        semester: 'Even Semester 2024/2025',
        isActive: true,
      },
      {
        id: 'sched-003',
        roomId: 'room-fif-lab-multi',
        courseCode: 'MM3204',
        courseName: 'Graphics & Multimedia Design',
        lecturerName: 'Ahmad Fauzi, M.Ds.',
        classGroup: 'DS-47-02',
        dayOfWeek: 3,
        startTime: '08:30',
        endTime: '11:30',
        semester: 'Even Semester 2024/2025',
        isActive: true,
      },
      {
        id: 'sched-004',
        roomId: 'room-ku3-0301',
        courseCode: 'CS3101',
        courseName: 'Distributed Database Management Systems',
        lecturerName: 'Hendra Gunawan, Ph.D.',
        classGroup: 'IF-47-01',
        dayOfWeek: 4,
        startTime: '13:30',
        endTime: '16:30',
        semester: 'Even Semester 2024/2025',
        isActive: true,
      },
      {
        id: 'sched-005',
        roomId: 'room-aula-ku3',
        courseCode: 'KU1001',
        courseName: 'General Lecture: Entrepreneurship & Professional Ethics',
        lecturerName: 'Entrepreneurship Lecturers Team',
        classGroup: 'GABUNGAN-SE-IF',
        dayOfWeek: 5,
        startTime: '08:00',
        endTime: '10:30',
        semester: 'Even Semester 2024/2025',
        isActive: true,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(schema.blackoutPeriods)
    .values([
      {
        id: 'bo-001',
        roomId: null,
        title: 'Midterm Exam Week (Even Semester)',
        reason:
          'All classrooms and laboratories are allocated for centralized written exams.',
        startDate: new Date('2025-04-14T00:00:00Z'),
        endDate: new Date('2025-04-25T23:59:59Z'),
        isActive: true,
        createdBy: 'Academic Administration Bureau (BAA)',
      },
      {
        id: 'bo-002',
        roomId: 'room-fif-lab-multi',
        title: 'Network Maintenance & Workstation Upgrade',
        reason:
          'Installing new GPUs and upgrading the multimedia lab server storage for industry certification.',
        startDate: new Date('2025-03-20T08:00:00Z'),
        endDate: new Date('2025-03-22T17:00:00Z'),
        isActive: true,
        createdBy: 'FIF Laboratory',
      },
      {
        id: 'bo-003',
        roomId: 'room-aula-ku3',
        title: 'Rehearsal & Open Graduation Ceremony (Wave II)',
        reason: 'Room preparation for the university graduation protocol.',
        startDate: new Date('2025-05-02T07:00:00Z'),
        endDate: new Date('2025-05-03T22:00:00Z'),
        isActive: true,
        createdBy: 'Logistics & Facilities Division',
      },
    ])
    .onConflictDoNothing();

  const tomorrow = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  const inTwoDays = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
  const twoDaysAgo = new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10);

  await db
    .insert(schema.bookings)
    .values([
      {
        id: 'book-101',
        roomId: 'room-tult-0701',
        userId: 'user-raka',
        bookingDate: tomorrow,
        startTime: '09:00',
        endTime: '12:00',
        purpose: 'Additional Tutorial for Object-Oriented Programming',
        status: 'pending',
        beforePhotoUrl:
          'https://images.unsplash.com/photo-1580582932707-520aed937b7b?auto=format&fit=crop&w=600&q=80',
        afterPhotoUrl:
          'https://images.unsplash.com/photo-1580582932707-520aed937b7b?auto=format&fit=crop&w=600&q=80',
        predictedLayout: 'Standard',
        cvConfidence: 0.92,
        inspectionStatus: 'pending',
      },
      {
        id: 'book-102',
        roomId: 'room-ku3-0301',
        userId: 'user-siti',
        bookingDate: inTwoDays,
        startTime: '13:30',
        endTime: '15:30',
        purpose: 'HIMA RPL 2026 Information & Communication Division Work Meeting',
        status: 'approved',
        beforePhotoUrl:
          'https://images.unsplash.com/photo-1524178232363-1fb2b075b655?auto=format&fit=crop&w=600&q=80',
        afterPhotoUrl:
          'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=600&q=80',
        predictedLayout: 'Discussion',
        cvConfidence: 0.88,
        inspectionStatus: 'pending',
      },
      {
        id: 'book-103',
        roomId: 'room-fif-lab-multi',
        userId: 'user-fajar',
        bookingDate: yesterday,
        startTime: '10:00',
        endTime: '12:30',
        purpose: 'Joint Practice for the Game Development Expo',
        status: 'rejected',
        rejectionReason:
          'The room is being used for a regular Computer Graphics lab (schedule conflict).',
        beforePhotoUrl:
          'https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=600&q=80',
        afterPhotoUrl:
          'https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=600&q=80',
        predictedLayout: 'Standard',
        cvConfidence: 0.95,
        inspectionStatus: 'pending',
      },
      {
        id: 'book-104',
        roomId: 'room-tult-1102',
        userId: 'user-raka',
        bookingDate: twoDaysAgo,
        startTime: '14:00',
        endTime: '16:00',
        purpose: 'Dress Rehearsal for the National Software Engineering Seminar',
        status: 'approved',
        beforePhotoUrl:
          'https://images.unsplash.com/photo-1580582932707-520aed937b7b?auto=format&fit=crop&w=600&q=80',
        afterPhotoUrl:
          'https://images.unsplash.com/photo-1517245386807-bb43f82c33c4?auto=format&fit=crop&w=600&q=80',
        predictedLayout: 'Standard',
        cvConfidence: 0.94,
        inspectionStatus: 'verified',
        inspectionNotes: 'Room returned in clean and standard layout.',
        inspectedBy: 'user-admin',
        inspectedAt: new Date(),
      },
    ])
    .onConflictDoNothing();

  console.log('Seed completed successfully.');
  await client.close();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
