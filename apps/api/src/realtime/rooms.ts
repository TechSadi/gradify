/** Socket.IO room names (docs/SOCKET-EVENTS.md). One place, so senders and joiners agree. */

/** Every socket of one teacher. */
export const teacherRoom = (userId: string): string => `teacher:${userId}`;

/** Every socket of one student. */
export const participantRoom = (participantId: string): string => `participant:${participantId}`;

/** Every student socket of a session, joined on connect. */
export const sessionStudentsRoom = (sessionId: string): string => `session:${sessionId}:students`;

/** The owner's sockets watching a session's live view, joined by live:watch. */
export const sessionTeachersRoom = (sessionId: string): string => `session:${sessionId}:teacher`;
