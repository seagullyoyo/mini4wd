#include <cassert>
#include "../include/Interaction.h"
int main() {
  RaceTimer t; t.reset(1); RaceButton a;
  assert(a.press(t,100)); assert(t.state==RaceTimer::Running && t.startedAt==100);
  assert(a.committed(t).state==RaceTimer::Idle); assert(a.release(t,150));
  assert(a.committed(t).state==RaceTimer::Running);
  assert(a.press(t,1100)); assert(t.count==1 && t.laps[0]==1000);
  assert(a.committed(t).count==0); assert(!a.tick(t,1999)); assert(a.tick(t,2000));
  assert(t.state==RaceTimer::Finished && t.count==0 && t.total==1000);
  assert(t.revision==3); assert(!a.release(t,2200));
  t.reset(2); t.start(100);
  for(int i=1;i<=4;i++) { assert(a.press(t,100+1000*i)); assert(a.release(t,150+1000*i)); }
  assert(t.count==4); assert(a.press(t,5100));
  assert(t.state==RaceTimer::Finished && t.count==5); // UI is immediate.
  assert(a.committed(t).state==RaceTimer::Running && a.committed(t).count==4);
  assert(a.tick(t,6000)); assert(t.count==4 && t.total==5000); // No phantom fifth lap.
  t.reset(3);t.start(0);
  for(int i=1;i<=5;i++) { a.press(t,1000*i); a.release(t,1000*i+40); }
  assert(t.count==5 && a.committed(t).state==RaceTimer::Finished);
  assert(!a.press(t,9000));
  t.reset(4);a.press(t,100);t.reset(5);assert(!a.tick(t,1000));assert(t.state==RaceTimer::Idle);
  a.press(t,1100);assert(a.tick(t,2000));assert(t.state==RaceTimer::Running); // Holding the start press doesn't finish.
  a.release(t,2100);a.press(t,2200);a.release(t,2250);a.press(t,2300);a.release(t,2350);
  assert(t.count==2); // Fast separate presses no longer mean double-click finish.
  t.reset(6);t.start(0xfffff000u);a.press(t,0xfffffff0u);
  assert(a.tick(t,0x380u));assert(t.state==RaceTimer::Finished && t.count==0 && t.total==0xff0u);
  ScreenPolicy s; s.wake(100); s.tick(10100,false); assert(s.dim && !s.off);
  s.tick(30100,false); assert(s.off); s.wake(40000);
  // Extended BLE timeout keeps screen awake up to 60s when waiting for phone sync.
  s.tick(55000,false,true); assert(!s.dim && !s.off);
  s.tick(60000,false,true); assert(s.dim && !s.off);
  s.tick(100000,false,true); assert(s.off);
  s.wake(110000); s.tick(200000,true); assert(!s.off && !s.dim);
  s.toggle(200100); s.tick(300000,true); assert(s.off); s.toggle(300100); assert(!s.off);
  PowerGesture p; assert(p.update(true,0)==PowerGesture::None); assert(p.update(false,500)==PowerGesture::None);
  p.update(true,1000); assert(p.update(false,1100)==PowerGesture::Toggle); assert(p.lastReleasedAt==1100);
  p.update(true,2000); assert(p.readyToShutdown(3200)); assert(p.update(false,3300)==PowerGesture::Shutdown);
  p.update(true,4000); assert(p.update(false,4020)==PowerGesture::None);
  // Power key wake from light sleep: even an immediate release triggers Toggle, and holding reaches Shutdown.
  p.beginWakePress(10); assert(p.down); assert(p.update(false,15)==PowerGesture::Toggle);
  p.beginWakePress(5000); assert(!p.readyToShutdown(6159)); assert(p.readyToShutdown(6160));
  assert(p.update(false,6200)==PowerGesture::Shutdown);
  // StandbyPolicy only allows light sleep when screen is off, not running, not pending, disconnected, and all buttons released.
  assert(StandbyPolicy::canEnter(true, false, false, false, false, true, true));
  assert(!StandbyPolicy::canEnter(false, false, false, false, false, true, true));
  assert(!StandbyPolicy::canEnter(true, true, false, false, false, true, true));
  assert(!StandbyPolicy::canEnter(true, false, true, false, false, true, true));
  assert(!StandbyPolicy::canEnter(true, false, false, true, false, true, true));
  assert(!StandbyPolicy::canEnter(true, false, false, false, true, true, true));
  assert(!StandbyPolicy::canEnter(true, false, false, false, false, false, true));
  assert(!StandbyPolicy::canEnter(true, false, false, false, false, true, false));
  assert(!StandbyPolicy::shouldWakeFromPowerPoll(false, 0x00, 0x00));
  assert(!StandbyPolicy::shouldWakeFromPowerPoll(false, 0x02, 0x00)); // Bit1 WAKEUP (IMU/GPIO/VIN) must NOT wake screen!
  assert(!StandbyPolicy::shouldWakeFromPowerPoll(false, 0x01, 0x01)); // Stale baseline bit ignored.
  assert(StandbyPolicy::shouldWakeFromPowerPoll(false, 0x01, 0x00));  // Fresh single-click wakes.
  assert(StandbyPolicy::shouldWakeFromPowerPoll(false, 0x04, 0x00));  // Fresh double-click wakes.
  assert(StandbyPolicy::shouldWakeFromPowerPoll(true, 0x00, 0x00));   // Held power key wakes.
  // WakeSwallow absorbs wake press + release on A/B without eating subsequent normal presses.
  WakeSwallow w; w.arm(true, false);
  assert(w.consumeA(false)); assert(w.buttonA);
  assert(w.consumeA(true)); assert(!w.buttonA);
  assert(!w.consumeA(false));
  w.arm(false, true);
  assert(w.consumeB(true)); assert(!w.buttonB);
  assert(!w.consumeB(true));
}
