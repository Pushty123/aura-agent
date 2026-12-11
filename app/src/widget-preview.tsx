import { createRoot } from 'react-dom/client';
import { AuraWidget } from './components/AuraWidget';

createRoot(document.getElementById('root')!).render(
  <div style={{ padding: 16, maxWidth: 720 }}>
    <AuraWidget sleepHours={7.75} steps={6320} screenMinutes={192} mood={5} balanceScore={92} weekScores={[55, 62, 70, 81, 92]} isDemo />
  </div>
);