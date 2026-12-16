import { useState } from 'react';
import { GameScreen } from './components/GameScreen';
import { Landing } from './components/Landing';
import type { Session } from './types';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);

  if (!session) {
    return <Landing onStart={setSession} />;
  }

  return (
    <GameScreen
      key={`${session.mode}-${session.id}-${session.room}`}
      session={session}
      onExit={() => setSession(null)}
    />
  );
}
