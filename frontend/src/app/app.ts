import { parks, shore } from './island';
import { world, type LightPlan, type ParkingStatus } from './world';
import {
  Component,
  ElementRef,
  ViewChild,
  OnDestroy,
  OnInit,
  computed,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';

type Point = { id: string; x: number; y: number };
type Road = { from: string; to: string; name: string; closed: boolean; speed_kph: number };
type Place = {
  address: string;
  label?: string;
  id: string;
  name: string;
  kind: string;
  node: string;
};
type City = {
  lights: LightPlan;
  name: string;
  synthetic: boolean;
  width: number;
  height: number;
  nodes: Point[];
  roads: Road[];
  places: Place[];
};
type Car = {
  id: string;
  name: string;
  x: number;
  y: number;
  heading_deg: number;
  speed_kph: number;
  battery_percent: number;
  odometer_km: number;
  state: string;
  mode: string;
  destination_id: string;
  route: string[];
  route_index: number;
  last_sequence: number;
  last_seen: string | null;
};
type Estimate = {
  distance_m: number;
  energy_kwh: number;
  arrival_soc: number;
  eta_seconds: number;
};

function cookie(name: string): string {
  return (
    document.cookie
      .split('; ')
      .find((part) => part.startsWith(name + '='))
      ?.slice(name.length + 1) ?? ''
  );
}
class SessionExpired extends Error {}

async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-CSRFToken'] = decodeURIComponent(cookie('csrftoken'));
  const response = await fetch('/api/' + path, {
    method,
    headers,
    credentials: 'same-origin',
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 403 && method === 'GET') throw new SessionExpired();
  const data = await response.json();
  if (!response.ok) {
    if (path.includes('login')) throw new Error('Check your name and password.');
    throw new Error('Something went wrong. Please try again.');
  }
  return data as T;
}

@Component({
  imports: [FormsModule],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App implements OnInit, OnDestroy {
  username = '';
  password = '';
  readonly authenticated = signal(false);
  readonly restoring = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly city = signal<City | null>(null);
  readonly car = signal<Car | null>(null);
  readonly estimate = signal<Estimate | null>(null);
  readonly selectedDestination = signal('');
  readonly preview = signal<string[]>([]);
  resetView() {
    this.camera.set(0);
    document.querySelector('canvas')?.dispatchEvent(new MouseEvent('dblclick'));
  }
  readonly camera = signal(0);
  readonly parking = signal<ParkingStatus | null>(null);
  readonly locked = computed(
    () => !!this.parking() || ['driving', 'paused'].includes(this.car()?.state ?? ''),
  );
  readonly here = computed(() => {
    const car = this.car();
    return this.city()?.nodes.find((n) => n.x === car?.x && n.y === car?.y)?.id;
  });
  readonly currentPlace = computed(() => {
    const id = this.selectedDestination() || this.car()?.destination_id || this.here();
    return this.city()?.places.find((p) => p.id === id || p.node === id);
  });
  readonly pin = computed(() => {
    const id = this.selectedDestination() || this.car()?.destination_id;
    return id?.startsWith('pin-') ? this.point(id) : null;
  });
  name(id: string) {
    if (id.startsWith('pin-')) return 'Map pin';
    return this.currentPlace()?.name || (id ? 'Intersection ' + id : 'Current location');
  }
  readonly coast = shore.map((pair) => pair.join(',')).join(' ');
  readonly aerial = signal('');
  readonly satellite = signal(false);
  readonly parks = parks;
  major(road: Road) {
    const a = this.point(road.from),
      b = this.point(road.to);
    return a.x === b.x ? [240, 630].includes(a.x) : [290, 590].includes(a.y);
  }
  readonly zoom = signal(1);
  readonly center = signal({ x: 500, y: 400 });
  private drag?: { x: number; y: number; cx: number; cy: number; scale: number };
  private moved = false;
  bounds() {
    const v = this.center();
    const w = 1000 / this.zoom(),
      h = 800 / this.zoom();
    return {
      x: Math.max(0, Math.min(1000 - w, v.x - w / 2)),
      y: Math.max(0, Math.min(800 - h, v.y - h / 2)),
      w,
      h,
    };
  }
  viewBox() {
    const { x, y, w, h } = this.bounds();
    return [x, y, w, h].join(' ');
  }
  scale(factor: number) {
    this.zoom.update((z) => Math.max(1, Math.min(5, z * factor)));
  }
  wheel(e: WheelEvent) {
    e.preventDefault();
    this.scale(Math.exp(-e.deltaY * 0.002));
  }
  begin(e: PointerEvent) {
    this.moved = false;
    const { x, y, w, h } = this.bounds();
    const svg = e.currentTarget as SVGSVGElement;
    this.drag = {
      x: e.clientX,
      y: e.clientY,
      cx: x + w / 2,
      cy: y + h / 2,
      scale: svg.getScreenCTM()!.a,
    };
  }
  pan(e: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    const dx = e.clientX - d.x,
      dy = e.clientY - d.y;
    if (!this.moved && Math.hypot(dx, dy) < 5) return;
    this.moved = true;
    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
    this.center.set({ x: d.cx - dx / d.scale, y: d.cy - dy / d.scale });
  }
  end() {
    this.drag = undefined;
  }
  pick(e: MouseEvent) {
    if (this.moved || this.locked()) return;
    const svg = e.currentTarget as SVGSVGElement;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    let best = Infinity;
    let pin = '';
    for (const road of this.city()?.roads ?? []) {
      const a = this.point(road.from),
        b = this.point(road.to);
      const x = Math.round(Math.max(a.x, Math.min(p.x, b.x)));
      const y = Math.round(Math.max(a.y, Math.min(p.y, b.y)));
      const distance = Math.hypot(x - p.x, y - p.y);
      if (distance >= best) continue;
      best = distance;
      // Keep the stop outside the crosswalk and the turning arc.
      const inset = (value: number, lo: number, hi: number) =>
        lo === hi ? lo : Math.max(lo + 14, Math.min(hi - 14, value));
      pin = road.closed ? '' : `pin-${inset(x, a.x, b.x)}-${inset(y, a.y, b.y)}`;
    }
    if (!pin || best > 22) {
      if (!this.locked()) this.error.set('Tap an open road.');
      return;
    }
    void this.choose(pin);
  }
  clear() {
    this.preview.set([]);
    this.selectedDestination.set('');
    this.estimate.set(null);
  }
  private previewRequest = 0;
  readonly planning = signal(false);
  async choose(id: string) {
    if (this.busy() || this.locked()) return;
    const request = ++this.previewRequest;
    this.planning.set(true);
    this.clear();
    this.error.set('');
    try {
      const result = await api<{ route: { nodes: string[] }; estimate: Estimate }>(
        'route/',
        'POST',
        { destination_id: id, preview: true },
      );
      if (request !== this.previewRequest) return;
      if (result.estimate.distance_m === 0) {
        this.error.set('You are here. Pick another place.');
        return;
      }
      this.selectedDestination.set(id);
      this.preview.set(result.route.nodes);
      this.estimate.set(result.estimate);
    } catch (err) {
      if (request === this.previewRequest) this.error.set((err as Error).message);
    } finally {
      if (request === this.previewRequest) this.planning.set(false);
    }
  }
  readonly preference = signal<'fastest' | 'efficient'>('fastest');

  readonly nodes = computed(() => new Map((this.city()?.nodes ?? []).map((n) => [n.id, n])));
  readonly vehicle = computed(() => {
    const car = this.car();
    if (!car) return null;
    let remaining = 0;
    let previous: { x: number; y: number } = car;
    for (let i = car.route_index; i < car.route.length; i++) {
      const next = this.point(car.route[i]);
      remaining += Math.hypot(next.x - previous.x, next.y - previous.y);
      previous = next;
    }
    return { ...car, remaining };
  });
  readonly originName = computed(() => {
    const start = this.here();
    if (!start) return 'your location';
    return this.city()?.places.find((p) => p.node === start)?.name ?? 'Intersection ' + start;
  });
  private timer?: ReturnType<typeof setInterval>;

  readonly pose = signal<{ x: number; y: number; heading_deg: number; remaining: number } | null>(
    null,
  );
  private streetCanvas?: HTMLCanvasElement;
  private dispose?: () => void;
  @ViewChild('street')
  set street(canvas: ElementRef<HTMLCanvasElement> | undefined) {
    // Angular can refresh the query when a different dashboard panel changes.
    // Rebuild the scene only when the actual canvas is replaced.
    if (this.streetCanvas === canvas?.nativeElement) return;
    this.streetCanvas = canvas?.nativeElement;
    this.dispose?.();
    this.dispose = undefined;
    if (!canvas) return;
    try {
      this.dispose = world(
        canvas.nativeElement,
        () => this.vehicle(),
        () => this.city()?.lights,
        (id) => this.point(id),
        (point) => this.pose.set(point),
        (status) => this.parking.set(status),
        () => this.camera(),
        (url) => this.aerial.set(url),
      );
    } catch {
      this.error.set('Turn on WebGL 2 to see the street.');
    }
  }
  async ngOnInit() {
    try {
      await api('auth/me/');
      await this.load();
    } catch (err) {
      if (!(err instanceof SessionExpired))
        this.error.set('Could not restore the session. Please sign in.');
    } finally {
      this.restoring.set(false);
    }
  }
  ngOnDestroy() {
    this.dispose?.();
    if (this.timer) clearInterval(this.timer);
  }
  private startPolling() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      void this.refresh();
    }, 250);
  }
  async login() {
    if (this.busy() || !this.username.trim() || !this.password) return;
    this.error.set('');
    this.busy.set(true);
    try {
      await api('auth/csrf/');
      await api('auth/login/', 'POST', { username: this.username, password: this.password });
      this.password = '';
      await this.load();
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
  async logout() {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await api('auth/logout/', 'POST');
      this.endSession();
    } catch {
      this.error.set('Could not sign out. Please try again.');
    } finally {
      this.busy.set(false);
    }
  }
  private endSession() {
    this.error.set('');
    this.aerial.set('');
    this.camera.set(0);
    this.satellite.set(false);
    this.zoom.set(1);
    this.center.set({ x: 500, y: 400 });
    this.end();
    this.authenticated.set(false);
    this.previewRequest++;
    this.planning.set(false);
    this.username = '';
    this.password = '';
    this.car.set(null);
    this.clear();
    this.parking.set(null);
    this.pose.set(null);
    this.city.set(null);
    if (this.timer) clearInterval(this.timer);
  }
  private async load() {
    const [city, car] = await Promise.all([api<City>('city/'), api<Car>('vehicle/')]);
    this.city.set(city);
    this.car.set(car);
    this.authenticated.set(true);
    this.startPolling();
  }
  private polling = false;
  async refresh() {
    if (!this.authenticated() || this.busy() || this.polling) return;
    this.polling = true;
    const previous = this.car();
    try {
      const car = await api<Car>('vehicle/');
      if (this.busy() || previous !== this.car()) return;
      this.car.set(car);
    } catch (err) {
      if (previous !== this.car() || this.busy()) return;
      if (err instanceof SessionExpired) this.endSession();
      else this.error.set((err as Error).message);
    } finally {
      this.polling = false;
    }
  }
  async route(placeId = this.selectedDestination()) {
    if (!placeId || this.busy() || this.planning() || this.locked()) return;
    this.error.set('');
    this.busy.set(true);
    try {
      const result = await api<{ vehicle: Car; estimate: Estimate }>('route/', 'POST', {
        destination_id: placeId,
        preference: this.preference(),
      });
      this.car.set(result.vehicle);
      this.estimate.set(result.estimate);
      this.clear();
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
  async control(action: string, extra: object = {}) {
    if (this.busy() || this.planning() || this.parking()) return;
    this.error.set('');
    this.busy.set(true);
    try {
      const result = await api<Car>('control/', 'POST', { action, ...extra });
      if (action === 'cancel') this.clear();
      if (action === 'park') this.parking.set({ gear: 'R', speed: 0, progress: 0 });
      this.car.set(result);
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
  point(id: string): Point {
    if (id.startsWith('pin-')) {
      const [, x, y] = id.split('-');
      return { id, x: Number(x), y: Number(y) };
    }
    return this.nodes().get(id) ?? { id, x: 0, y: 0 };
  }
  routePoints(): string {
    const car = this.car();
    if (!car || (!this.preview().length && !this.locked()) || this.parking()) return '';
    const route = this.preview().length ? this.preview() : car.route.slice(car.route_index);
    return [car, ...route.map((id) => this.point(id))].map((p) => p.x + ',' + p.y).join(' ');
  }
  readonly Math = Math;
}
