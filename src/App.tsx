import { Redirect, Route, Switch } from 'wouter'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { ImportScreen } from './screens/ImportScreen.tsx'
import { BackupScreen, CatalogScreen, MoreScreen, PlansScreen, PromptScreen } from './screens/MoreScreens.tsx'
import { ExerciseDetail } from './screens/history/ExerciseDetail.tsx'
import { HistoryScreen } from './screens/history/HistoryScreen.tsx'
import { SessionDetail } from './screens/history/SessionDetail.tsx'
import { MobilityTab } from './screens/mobility/MobilityTab.tsx'
import { DayScreen } from './screens/plan/DayScreen.tsx'
import { NewPlanScreen } from './screens/plan/NewPlanScreen.tsx'
import { PlanScreen } from './screens/plan/PlanScreen.tsx'
import { ProgramTab } from './screens/ProgramTab.tsx'
import { SyncScreen } from './screens/SyncScreen.tsx'
import { WorkoutScreen } from './screens/WorkoutScreen.tsx'
import { GlassNav } from './ui/GlassNav.tsx'
import { Button } from './ui/ui.tsx'

function UpdateBanner() {
  // immediate: the app renders after the DB seed, when the window 'load' event has usually already fired.
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({ immediate: true })
  if (!needRefresh) return null
  return (
    <div className="pt-safe fixed inset-x-0 top-0 z-50 flex justify-center px-4">
      <div className="mt-2 flex w-full max-w-md items-center gap-2 rounded-full bg-surface py-2 pr-2 pl-5 shadow-soft">
        <span className="flex-1 text-[15px] font-bold">Neue Version verfügbar</span>
        <Button size="sm" variant="ghost" onClick={() => setNeedRefresh(false)}>
          Später
        </Button>
        <Button size="sm" variant="primary" onClick={() => updateServiceWorker(true)}>
          Neu laden
        </Button>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <>
      <UpdateBanner />
      <GlassNav />
      <main>
        <Switch>
          <Route path="/">
            <Redirect to="/strength" replace />
          </Route>
          <Route path="/strength">
            <ProgramTab type="strength" />
          </Route>
          <Route path="/cardio">
            <ProgramTab type="cardio" />
          </Route>
          <Route path="/mobility/:view?">{(params) => <MobilityTab view={params.view} />}</Route>
          {/* Old German paths from the first build. */}
          <Route path="/kraft">
            <Redirect to="/strength" replace />
          </Route>
          <Route path="/reha">
            <Redirect to="/mobility" replace />
          </Route>
          <Route path="/training/:id">{(params) => <WorkoutScreen key={params.id} id={params.id} />}</Route>
          <Route path="/plan/neu/strength">
            <NewPlanScreen key="strength" type="strength" />
          </Route>
          <Route path="/plan/neu/cardio">
            <NewPlanScreen key="cardio" type="cardio" />
          </Route>
          <Route path="/plan/:id/woche/:week/neu">{(p) => <DayScreen planId={p.id} week={Number(p.week)} dayKey={null} />}</Route>
          <Route path="/plan/:id/woche/:week/tag/:key">
            {(p) => <DayScreen key={`${p.week}/${p.key}`} planId={p.id} week={Number(p.week)} dayKey={p.key} />}
          </Route>
          <Route path="/plan/:id/woche/:week">{(p) => <PlanScreen planId={p.id} week={Number(p.week)} />}</Route>
          <Route path="/plan/:id">{(p) => <PlanScreen planId={p.id} week={null} />}</Route>
          <Route path="/verlauf/einheit/:id">{(params) => <SessionDetail key={params.id} id={params.id} />}</Route>
          <Route path="/verlauf/uebung/:id">{(params) => <ExerciseDetail key={params.id} id={params.id} />}</Route>
          <Route path="/verlauf/:view?">{(params) => <HistoryScreen view={params.view} />}</Route>
          <Route path="/mehr" component={MoreScreen} />
          <Route path="/mehr/import" component={ImportScreen} />
          <Route path="/mehr/prompt" component={PromptScreen} />
          <Route path="/mehr/plaene" component={PlansScreen} />
          <Route path="/mehr/katalog" component={CatalogScreen} />
          <Route path="/mehr/backup" component={BackupScreen} />
          <Route path="/mehr/sync" component={SyncScreen} />
          <Route>
            <Redirect to="/strength" replace />
          </Route>
        </Switch>
      </main>
    </>
  )
}
