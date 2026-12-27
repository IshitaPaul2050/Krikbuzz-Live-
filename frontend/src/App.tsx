import { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  BellOff,
  ClipboardList,
  LogIn,
  LogOut,
  MessageCircle,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  StepForward,
  Trophy,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { ChatPanel } from './components/ChatPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { Scoreboard } from './components/Scoreboard';
import { ScorecardView } from './components/ScorecardView';
import { useLiveMatch } from './hooks/useLiveMatch';
import type { PublicUser } from './types';

type TabKey = 'feed' | 'scorecard' | 'predict' | 'chat' | 'ask';
type LeftTabKey = 'feed' | 'scorecard';
type RightTabKey = 'predict' | 'chat' | 'ask';

const DEMO_MATCH_ID = 'demo';

export function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [mobileTab, setMobileTab] = useState<TabKey>('feed');
  const [leftTab, setLeftTab] = useState<LeftTabKey>('feed');
  const [rightTab, setRightTab] = useState<RightTabKey>('predict');
  const [wicketAlerts, setWicketAlerts] = useState(false);
  const [adminBusy, setAdminBusy] = useState(false);

  const live = useLiveMatch(DEMO_MATCH_ID, wicketAlerts);

  useEffect(() => {
    if (!getStoredToken()) return;
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      });
  }, []);

  async function toggleWicketAlerts() {
    if (typeof Notification === 'undefined') return;
    if (wicketAlerts) {
      setWicketAlerts(false);
      return;
    }
    const perm =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
    setWicketAlerts(perm === 'granted');
  }

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
  }

  async function handleAdminAction(action: 'step' | 'start' | 'stop', count = 1) {
    setAdminBusy(true);
    try {
      await api.simulate(DEMO_MATCH_ID, action, count);
    } finally {
      setAdminBusy(false);
    }
  }

  const latestSummary = live.summaries[0] ?? null;

  return (
    <>
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            K
          </span>
          <span>Krikbuzz Live</span>
        </div>

        <div className="header-actions">
          <span
            className={`status-pill status-${live.connectionStatus}`}
            role="status"
            aria-label={`Connection status: ${live.connectionStatus}`}
          >
            <span className="pulse-dot" aria-hidden="true" />
            {live.connectionStatus}
          </span>

          <button
            type="button"
            className={`icon-btn ${wicketAlerts ? 'active' : ''}`}
            onClick={() => void toggleWicketAlerts()}
            aria-label={wicketAlerts ? 'Disable wicket alerts' : 'Enable wicket alerts'}
            title="Push notifications for wickets"
          >
            {wicketAlerts ? <Bell size={16} /> : <BellOff size={16} />}
          </button>

          {user ? (
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleLogout}
              aria-label={`Log out ${user.name}`}
            >
              <span>{user.name}</span>
              <LogOut size={14} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowAuth(true)}
            >
              <LogIn size={14} aria-hidden="true" />
              <span>Sign in</span>
            </button>
          )}
        </div>
      </header>

      <main className="container">
        {live.replayedCount > 0 && (
          <div className="banner banner-info" role="status">
            <span>
              Caught up automatically — replayed <strong>{live.replayedCount}</strong> missed{' '}
              {live.replayedCount === 1 ? 'ball' : 'balls'} in order.
            </span>
          </div>
        )}

        {live.error && (
          <div className={`banner ${live.isFromCache ? 'banner-warn' : 'banner-error'}`} role="alert">
            <span>{live.error}</span>
            <button type="button" className="btn btn-sm" onClick={live.retry}>
              <RefreshCw size={13} aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {user?.role === 'admin' && (
          <div className="admin-bar" aria-label="Admin simulator controls">
            <span>
              <strong>Admin controls</strong> · Last seq #{live.lastSeq}
            </span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={adminBusy}
                onClick={() => void handleAdminAction('step', 1)}
              >
                <StepForward size={13} /> +1 ball
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={adminBusy}
                onClick={() => void handleAdminAction('step', 6)}
              >
                +6 balls
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={adminBusy}
                onClick={() => void handleAdminAction('start')}
              >
                <Play size={13} /> Start
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={adminBusy}
                onClick={() => void handleAdminAction('stop')}
              >
                <Square size={13} /> Stop
              </button>
            </div>
          </div>
        )}

        {live.loading ? (
          <section className="card scoreboard" aria-busy="true" aria-label="Loading match">
            <div className="skeleton" style={{ width: '40%', marginBottom: 12 }} />
            <div className="skeleton" style={{ width: '60%', height: 42, marginBottom: 12 }} />
            <div className="skeleton" style={{ width: '80%' }} />
          </section>
        ) : live.match && live.scorecard ? (
          <>
            <Scoreboard
              match={live.match}
              scorecard={live.scorecard}
              lastBallFlash={live.lastBallFlash}
            />

            {latestSummary && (
              <section className="summary-card" aria-label="AI innings summary">
                <h3>
                  <Sparkles size={15} aria-hidden="true" />
                  Innings {latestSummary.innings} AI Summary
                </h3>
                <p>{latestSummary.summaryText}</p>
                <ul>
                  {latestSummary.highlights.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </section>
            )}

            <div className="desktop-grid">
              {/* Left column (Desktop: Feed / Scorecard; Mobile: active tab) */}
              <div className="card">
                <div className="tabs desktop-only" role="tablist" aria-label="Match view" style={{ margin: '10px 10px 0' }}>
                  <button
                    type="button"
                    role="tab"
                    className="tab-btn"
                    aria-selected={leftTab === 'feed'}
                    onClick={() => setLeftTab('feed')}
                  >
                    <Activity size={15} aria-hidden="true" />
                    Ball-by-ball
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="tab-btn"
                    aria-selected={leftTab === 'scorecard'}
                    onClick={() => setLeftTab('scorecard')}
                  >
                    <ClipboardList size={15} aria-hidden="true" />
                    Scorecard
                  </button>
                </div>

                <div className="mobile-panel-switcher">
                  <div className="only-desktop">
                    {leftTab === 'feed' ? (
                      <BallFeed balls={live.balls} />
                    ) : (
                      <ScorecardView scorecard={live.scorecard} />
                    )}
                  </div>
                  <div className="only-mobile">
                    {mobileTab === 'feed' && <BallFeed balls={live.balls} />}
                    {mobileTab === 'scorecard' && <ScorecardView scorecard={live.scorecard} />}
                    {mobileTab === 'predict' && (
                      <PredictionsPanel
                        match={live.match}
                        scorecard={live.scorecard}
                        leaderboard={live.leaderboard}
                        user={user}
                        onRequireAuth={() => setShowAuth(true)}
                      />
                    )}
                    {mobileTab === 'chat' && (
                      <ChatPanel
                        matchId={DEMO_MATCH_ID}
                        messages={live.chatMessages}
                        user={user}
                        onRequireAuth={() => setShowAuth(true)}
                        onSent={live.appendChatLocal}
                      />
                    )}
                    {mobileTab === 'ask' && <AskPanel matchId={DEMO_MATCH_ID} />}
                  </div>
                </div>
              </div>

              {/* Right column (Desktop only: Predict / Chat / Ask AI) */}
              <div className="card only-desktop">
                <div className="tabs" role="tablist" aria-label="Fan engagement" style={{ margin: '10px 10px 0' }}>
                  <button
                    type="button"
                    role="tab"
                    className="tab-btn"
                    aria-selected={rightTab === 'predict'}
                    onClick={() => setRightTab('predict')}
                  >
                    <Trophy size={15} aria-hidden="true" />
                    Predict
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="tab-btn"
                    aria-selected={rightTab === 'chat'}
                    onClick={() => setRightTab('chat')}
                  >
                    <MessageCircle size={15} aria-hidden="true" />
                    Chat
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="tab-btn"
                    aria-selected={rightTab === 'ask'}
                    onClick={() => setRightTab('ask')}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    Ask AI
                  </button>
                </div>

                {rightTab === 'predict' && (
                  <PredictionsPanel
                    match={live.match}
                    scorecard={live.scorecard}
                    leaderboard={live.leaderboard}
                    user={user}
                    onRequireAuth={() => setShowAuth(true)}
                  />
                )}
                {rightTab === 'chat' && (
                  <ChatPanel
                    matchId={DEMO_MATCH_ID}
                    messages={live.chatMessages}
                    user={user}
                    onRequireAuth={() => setShowAuth(true)}
                    onSent={live.appendChatLocal}
                  />
                )}
                {rightTab === 'ask' && <AskPanel matchId={DEMO_MATCH_ID} />}
              </div>
            </div>
          </>
        ) : (
          <div className="card empty-state">
            Unable to load match data right now. Please try again.
          </div>
        )}
      </main>

      <nav className="bottom-nav" role="tablist" aria-label="Match centre navigation">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'feed'}
          onClick={() => setMobileTab('feed')}
        >
          <Activity size={18} aria-hidden="true" />
          Feed
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'scorecard'}
          onClick={() => setMobileTab('scorecard')}
        >
          <ClipboardList size={18} aria-hidden="true" />
          Card
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'predict'}
          onClick={() => setMobileTab('predict')}
        >
          <Trophy size={18} aria-hidden="true" />
          Predict
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'chat'}
          onClick={() => setMobileTab('chat')}
        >
          <MessageCircle size={18} aria-hidden="true" />
          Chat
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'ask'}
          onClick={() => setMobileTab('ask')}
        >
          <Sparkles size={18} aria-hidden="true" />
          Ask AI
        </button>
      </nav>

      {showAuth && (
        <AuthModal onClose={() => setShowAuth(false)} onAuthenticated={setUser} />
      )}
    </>
  );
}
export default App;
