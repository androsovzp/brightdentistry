import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Hammer, Lock } from 'lucide-react';
import { DemoBar } from './components/DemoBar.jsx';
import { canOpen, SECTIONS, Shell, StatusStrips, Topbar } from './components/Shell.jsx';
import { EmptyState, Modal, Toast } from './components/ui.jsx';
import { AuditScreen } from './audit/AuditScreen.jsx';
import { CallsScreen } from './calls/CallsScreen.jsx';
import { DialogsScreen } from './dialogs/DialogsScreen.jsx';
import { OrdersScreen } from './orders/OrdersScreen.jsx';
import { PatientsScreen } from './patients/PatientsScreen.jsx';
import { SettingsScreen } from './settings/SettingsScreen.jsx';
import { SourcesScreen } from './sources/SourcesScreen.jsx';
import { StatsScreen } from './stats/StatsScreen.jsx';
import { SurveysScreen } from './surveys/SurveysScreen.jsx';
import { TextsScreen } from './texts/TextsScreen.jsx';
import { isForeign, needsReplyCount, splitReply } from './lib/dialogs.js';
import { useDrafts, useFiles, useMedia, useNow, useOutbox, useRoute, useStored } from './lib/hooks.js';

const KEYS = [
  [['J'], 'наступна розмова'], [['K'], 'попередня розмова'], [['R'], 'написати відповідь'], [['T'], 'взяти розмову'],
  [['Ctrl', 'Enter'], 'надіслати'], [['Esc'], 'скасувати надсилання або вийти з поля'], [['?'], 'ця підказка'],
];

export default function App({ api, onLogout }) {
  const snap = useSyncExternalStore(api.subscribe, api.getState);
  const [route, navigate] = useRoute();
  const now = useNow();
  const narrow = !useMedia('(min-width: 768px)');
  const wide = useMedia('(min-width: 1280px)');
  const [density, setDensity] = useStored('panel.density', 'auto');
  const [collapsed, setCollapsed] = useStored('panel.collapsed', 'false');
  const [drafts, setDraft, clearDrafts] = useDrafts(snap.meId);
  const [files, setFiles] = useFiles();
  const [toast, setToast] = useState(null);
  const [keys, setKeys] = useState(false);
  const [demoBar, setDemoBar] = useState(() => Boolean(api.demo) && !new URLSearchParams(window.location.search).has('nobar'));
  const [refreshing, setRefreshing] = useState(false);
  const closeToast = useCallback(() => setToast(null), []);
  const showKeys = useCallback(() => setKeys(true), []);

  const outbox = useOutbox(useCallback(async (id, text, lastIn, attached) => {
    const { dialogs, meId } = api.getState();
    const dialog = dialogs.find((d) => d.id === id);
    if (!dialog) throw new Error('розмову не знайдено');
    // За 5 секунд розмову міг узяти колега: двох відповідей пацієнт не отримає
    if (isForeign(dialog, meId)) throw new Error('розмову вже веде колега');
    for (const { text: caption, file, signed } of splitReply(text, attached)) {
      await api.reply(id, caption, lastIn, { file, signed }); // сервер прийняв; чи доставлено — видно біля самого повідомлення
      // Прийняте одразу прибираємо з поля: якщо далі станеться збій, повториться лише решта
      if (caption || !file) setDraft(id, '');
      if (file) setFiles(id, (all) => all.filter((f) => f !== file));
    }
  }, [api, setDraft, setFiles]));

  useEffect(() => {
    if (density === 'auto') delete document.documentElement.dataset.density;
    else document.documentElement.dataset.density = density;
  }, [density]);

  const section = SECTIONS.find((s) => s.id === route[0]) || SECTIONS[0];
  const me = snap.staff.find((s) => s.id === snap.meId);
  const allowed = canOpen(section, snap.role, me.canEditTexts);
  // У назві вкладки — лише розділ: екран видно стороннім
  useEffect(() => { document.title = `${section.label} · Команда`; }, [section]);
  useEffect(() => { if (allowed) api.view(section.id); }, [api, section.id, allowed]);

  const isDialogs = section.id === 'dialogs';
  const dialogId = isDialogs && snap.dialogs.some((d) => d.id === Number(route[1])) ? Number(route[1]) : null;
  const inConversation = narrow && dialogId !== null && !snap.loading;
  const counts = { dialogs: snap.loading ? 0 : needsReplyCount(snap.dialogs, snap.meId), calls: snap.loading ? 0 : snap.callsLeft || 0,
    patients: snap.loading ? 0 : snap.linkRequests || 0,
  };

  const refreshCards = async () => {
    setRefreshing(true);
    try { await api.refreshCards(); } catch (e) { setToast({ text: `Не вдалося оновити: ${e.message}` }); }
    setRefreshing(false);
  };

  const logout = onLogout && (async () => {
    try {
      await onLogout();
      clearDrafts();
    } catch (e) { setToast({ text: `Не вдалося вийти: ${e.message}` }); }
  });

  return (
    <div className="flex h-dvh flex-col">
      {demoBar && <DemoBar api={api} snap={snap} dialogId={dialogId} onHide={() => setDemoBar(false)} />}
      <div className="min-h-0 flex-1">
        <Shell
          snap={snap} current={section.id} counts={counts} density={density} setDensity={setDensity}
          collapsed={collapsed === 'true'} setCollapsed={(v) => setCollapsed(String(v))} hideNav={inConversation} onKeys={showKeys}
          onLogout={logout} sending={Object.keys(outbox.pending).length > 0} draftCount={new Set([...Object.keys(drafts), ...Object.keys(files)]).size}
        >
          {!inConversation && <Topbar title={section.label} snap={snap} now={now} />}
          <StatusStrips snap={snap} onRetry={api.reconnect} onRefreshCards={refreshCards} refreshing={refreshing} />
          <main className="flex min-h-0 flex-1 flex-col">
            {isDialogs ? (
              <DialogsScreen
                key={snap.loading ? 'loading' : 'ready'} // першу чергу обираємо, коли розмови вже завантажено
                api={api} snap={snap} now={now} route={route} navigate={navigate} drafts={drafts} setDraft={setDraft} files={files} setFiles={setFiles} outbox={outbox}
                notify={setToast} wide={wide} narrow={narrow} onKeys={showKeys}
              />
            ) : section.id === 'calls' ? (
              <CallsScreen api={api} snap={snap} route={route} navigate={navigate} notify={setToast} narrow={narrow} now={now} />
            ) : section.id === 'stats' && allowed ? (
              <StatsScreen api={api} route={route} navigate={navigate} notify={setToast} now={now} />
            ) : section.id === 'patients' ? (
              <PatientsScreen api={api} snap={snap} route={route} navigate={navigate} notify={setToast} now={now} />
            ) : section.id === 'surveys' ? (
              <SurveysScreen api={api} route={route} navigate={navigate} now={now} />
            ) : section.id === 'audit' && allowed ? (
              <AuditScreen api={api} route={route} navigate={navigate} notify={setToast} now={now} />
            ) : section.id === 'settings' && allowed ? (
              <SettingsScreen api={api} notify={setToast} now={now} />
            ) : section.id === 'texts' && allowed ? (
              <TextsScreen api={api} route={route} navigate={navigate} notify={setToast} narrow={narrow} wide={wide} />
            ) : section.id === 'orders' ? (
              <OrdersScreen api={api} route={route} navigate={navigate} notify={setToast} narrow={narrow} />
            ) : section.id === 'sources' ? (
              <SourcesScreen api={api} snap={snap} route={route} navigate={navigate} notify={setToast} />
            ) : (
              <EmptyState icon={allowed ? Hammer : Lock} title={allowed ? 'Цей розділ ще будуємо' : section.id === 'texts' ? 'Тексти бота змінює головний адміністратор' : 'Немає доступу'}>
                {allowed ? 'Поки що користуйтеся меню бота.' : section.id === 'texts'
                  ? 'Якщо потрібно виправити текст, напишіть головному адміністратору. Дозвіл на зміну текстів він вмикає в боті: Налаштування → Працівники.'
                  : 'Розділ відкритий лише для головного адміністратора.'}
              </EmptyState>
            )}
          </main>
        </Shell>
      </div>
      <Toast toast={toast} onClose={closeToast} />
      {keys && (
        <Modal title="Клавіші" onClose={() => setKeys(false)}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-row">
            {KEYS.map(([k, text]) => (
              <div key={text} className="contents"><dt className="flex items-center gap-1">{k.map((x) => <span key={x} className="kbd">{x}</span>)}</dt><dd>{text}</dd></div>
            ))}
          </dl>
          <p className="text-small text-ink-soft">Працюють і в українській розкладці. Під час введення тексту — лише Ctrl + Enter і Esc.</p>
          <div className="confirm-actions"><button type="button" className="btn-primary btn-xs" onClick={() => setKeys(false)}>Зрозуміло</button></div>
        </Modal>
      )}
    </div>
  );
}
