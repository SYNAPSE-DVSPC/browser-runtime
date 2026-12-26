import { useState } from 'react';
import { createRoot } from 'react-dom/client';

function App() {
  const [n, setN] = useState<number>(0);
  return <button onClick={() => setN(n + 1)}>Clicked {n} times</button>;
}
createRoot(document.getElementById('root')!).render(<App />);
