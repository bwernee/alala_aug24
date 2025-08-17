import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  QueryList,
  ViewChild,
  ViewChildren,
  NgZone,
} from '@angular/core';
import { ActionSheetController, AlertController, Platform } from '@ionic/angular';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';

interface VideoMeta {
  id: string;          // unique id
  path: string;        // filesystem path (e.g., 'videos/abc123.mp4')
  label?: string;      // user label
  createdAt: number;   // timestamp (ms)
  poster?: string;     // optional poster path
}

interface VideoView extends VideoMeta {
  src: string;         // playable URL (convertFileSrc or blob URL)
}

const STORAGE_KEY = 'alala_videos_v1';

@Component({
  selector: 'app-video-memories',
  templateUrl: './video-memories.page.html',
  styleUrls: ['./video-memories.page.scss'],
  standalone: false,
})
export class VideoMemoriesPage implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('cameraInput') cameraInput!: ElementRef<HTMLInputElement>;
  @ViewChild('galleryInput') galleryInput!: ElementRef<HTMLInputElement>;
  @ViewChild('reels') reelsEl?: ElementRef<HTMLElement>;
  @ViewChildren('vidRef') vidRefs!: QueryList<ElementRef<HTMLVideoElement>>;

  /** Patient Mode flag */
  isPatientMode = false;
  private patientModeListener?: (e: any) => void;

  /** Display list (newest first) */
  videos: VideoView[] = [];

  /** Per-index playback progress */
  progress: Array<{ current: number; duration: number }> = [];

  /** Inline edit state */
  editingIndex: number | null = null;
  editLabel = '';

  constructor(
    private plt: Platform,
    private cdr: ChangeDetectorRef,
    private zone: NgZone,                              // <-- NEW
    private actionSheetCtrl: ActionSheetController,
    private alertCtrl: AlertController,
  ) {}

  /* ---------- Lifecycle ---------- */

  async ngOnInit() {
    this.syncPatientMode();                            // <-- NEW: read on init
    // listen for changes from HomePage.togglePatientMode()
    this.patientModeListener = (e: any) => {
      // Ensure we update inside Angular so change detection runs
      this.zone.run(() => {                            // <-- NEW: wrap in zone
        this.isPatientMode = !!e?.detail;
        this.cdr.detectChanges();
      });
    };
    window.addEventListener('patientMode-changed', this.patientModeListener);

    await this.restoreFromStorage();
  }

  ngAfterViewInit(): void {
    this.progress = this.videos.map(() => ({ current: 0, duration: 0 }));
    this.vidRefs.forEach((ref) => (ref.nativeElement.muted = true));
  }

  /** Ionic fires this whenever the view is about to enter and become active */
  ionViewWillEnter() {                                // <-- NEW: re-sync every time page becomes visible
    this.syncPatientMode();
    this.cdr.detectChanges();
  }

  ngOnDestroy(): void {
    if (this.patientModeListener) {
      window.removeEventListener('patientMode-changed', this.patientModeListener);
    }
  }

  /** Read patient mode from localStorage */
  private syncPatientMode() {                         // <-- NEW helper
    this.isPatientMode = localStorage.getItem('patientMode') === 'true';
  }

  /* ---------- Add flow ---------- */

  async openAddMenu() {
    if (this.isPatientMode) return;
    const sheet = await this.actionSheetCtrl.create({
      header: 'Add Video',
      buttons: [
        { text: 'Record with Camera', icon: 'camera', handler: () => this.cameraInput?.nativeElement.click() },
        { text: 'Pick from Files', icon: 'folder-open', handler: () => this.galleryInput?.nativeElement.click() },
        { text: 'Cancel', role: 'cancel', icon: 'close' },
      ],
    });
    await sheet.present();
  }

  async onFilePicked(event: Event, source: 'camera' | 'gallery') {
    const input = event.target as HTMLInputElement;
    if (!input.files || !input.files.length) return;

    const file = input.files[0];
    const suggested = (file.name || '').replace(/\.[^.]+$/, '');
    const label = await this.promptForName('Add video name (optional)', suggested);

    const saved = await this.saveVideoFile(file, (label ?? '').trim() || undefined);

    // Newest first
    this.videos.unshift(saved);
    this.progress.unshift({ current: 0, duration: 0 });

    this.cdr.detectChanges();

    this.reelsEl?.nativeElement?.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => {
      const firstVideo = this.getVideo(0);
      if (firstVideo) {
        firstVideo.muted = true;
        firstVideo.play().catch(() => {});
      }
    }, 0);

    input.value = '';
    await this.persistMetadata();
  }

  /* ---------- Inline title editing ---------- */

  startEdit(i: number) {
    if (this.isPatientMode) return;
    this.editingIndex = i;
    this.editLabel = (this.videos[i].label || '').trim();
  }

  onEditLabelInput(ev: any) {
    const val = ev?.detail?.value ?? ev?.target?.value ?? '';
    this.editLabel = val;
  }

  async saveEdit(i: number) {
    if (this.editingIndex !== i) return;
    const newLabel = (this.editLabel || '').trim();
    this.videos[i].label = newLabel || undefined;
    this.editingIndex = null;
    this.editLabel = '';
    await this.persistMetadata();
    this.cdr.detectChanges();
  }

  cancelEdit() {
    this.editingIndex = null;
    this.editLabel = '';
  }

  /* ---------- Delete video (file + metadata) ---------- */

  async deleteVideo(i: number) {
    if (this.isPatientMode) return;
    const item = this.videos[i];
    if (!item) return;

    const confirm = await this.alertCtrl.create({
      header: 'Delete video?',
      message: 'This will remove the video from your device.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Delete', role: 'destructive' },
      ],
      backdropDismiss: true,
    });
    await confirm.present();
    const res = await confirm.onDidDismiss();
    if (res.role !== 'destructive') return;

    try {
      await Filesystem.deleteFile({ path: item.path, directory: Directory.Data });
    } catch {}

    this.videos.splice(i, 1);
    this.progress.splice(i, 1);

    await this.persistMetadata();
    this.cdr.detectChanges();
  }

  /* ---------- Video controls ---------- */

  onLoadedMeta(i: number) {
    const v = this.getVideo(i);
    if (!v) return;
    const dur = isFinite(v.duration) ? v.duration : 0;
    this.ensureProgressIndex(i);
    this.progress[i].duration = dur > 0 ? dur : 0;
  }

  onTimeUpdate(i: number) {
    const v = this.getVideo(i);
    if (!v) return;
    this.ensureProgressIndex(i);
    this.progress[i].current = v.currentTime || 0;
    if (!this.progress[i].duration && isFinite(v.duration)) {
      this.progress[i].duration = v.duration || 0;
    }
  }

  onSeek(ev: CustomEvent, i: number) {
    const value = (ev.detail as any).value ?? 0;
    const v = this.getVideo(i);
    if (!v) return;
    v.currentTime = Number(value) || 0;
  }

  onVideoTap(i: number) {
    const v = this.getVideo(i);
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }

  isPlaying(i: number): boolean {
    const v = this.getVideo(i);
    return !!v && !v.paused && !v.ended && v.currentTime > 0;
  }

  formatTime(sec: number): string {
    if (!sec || !isFinite(sec)) return '0:00';
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    const m = Math.floor(sec / 60);
    return `${m}:${s}`;
  }

  /* ---------- Storage helpers ---------- */

  private async persistMetadata() {
    const toSave: VideoMeta[] = this.videos.map(({ id, path, label, createdAt, poster }) => ({
      id, path, label, createdAt, poster,
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  }

  private async restoreFromStorage() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      this.videos = [];
      return;
    }
    let metas: VideoMeta[] = [];
    try {
      metas = JSON.parse(raw) as VideoMeta[];
    } catch {
      metas = [];
    }

    const views: VideoView[] = [];
    for (const meta of metas) {
      const src = await this.pathToSrc(meta.path);
      views.push({ ...meta, src });
    }
    this.videos = views.sort((a, b) => b.createdAt - a.createdAt);
  }

  private async saveVideoFile(file: File, label?: string): Promise<VideoView> {
    const base64 = await this.fileToBase64(file);

    const extMatch = file.name?.match(/\.[^.]+$/);
    const ext = extMatch ? extMatch[0] : '.mp4';
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const relPath = `videos/${id}${ext}`;

    await Filesystem.mkdir({ path: 'videos', directory: Directory.Data, recursive: true }).catch(() => {});

    await Filesystem.writeFile({
      path: relPath,
      data: base64,
      directory: Directory.Data,
      recursive: true,
    });

    const src = await this.pathToSrc(relPath);
    const createdAt = Date.now();
    const meta: VideoMeta = { id, path: relPath, label, createdAt };

    const existingRaw = localStorage.getItem(STORAGE_KEY);
    const list: VideoMeta[] = existingRaw ? (JSON.parse(existingRaw) as VideoMeta[]) : [];
    list.unshift(meta);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));

    return { ...meta, src };
  }

  private async pathToSrc(relPath: string): Promise<string> {
    if (Capacitor.isNativePlatform()) {
      const uri = await Filesystem.getUri({ path: relPath, directory: Directory.Data });
      return Capacitor.convertFileSrc ? Capacitor.convertFileSrc(uri.uri) : uri.uri;
    } else {
      const res = await Filesystem.readFile({ path: relPath, directory: Directory.Data });

      if (typeof res.data !== 'string') {
        const blob = res.data as Blob;
        return URL.createObjectURL(blob);
      }

      const b64 = res.data as string;
      const byteString = atob(b64);
      const len = byteString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = byteString.charCodeAt(i);

      const mime = relPath.endsWith('.webm') ? 'video/webm' :
                   relPath.endsWith('.mov')  ? 'video/quicktime' :
                   relPath.endsWith('.mkv')  ? 'video/x-matroska' :
                                               'video/mp4';
      const blob = new Blob([bytes], { type: mime });
      return URL.createObjectURL(blob);
    }
  }

  private fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read error'));
      reader.onload = () => {
        const result = (reader.result as string) || '';
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.readAsDataURL(file);
    });
  }

  /* ---------- Misc helpers ---------- */

  private getVideo(i: number): HTMLVideoElement | null {
    const ref = this.vidRefs?.get(i);
    return ref?.nativeElement ?? null;
  }

  private ensureProgressIndex(i: number) {
    if (!this.progress[i]) this.progress[i] = { current: 0, duration: 0 };
  }

  private async promptForName(header: string, value: string): Promise<string | null> {
    const alert = await this.alertCtrl.create({
      header,
      inputs: [{ name: 'label', type: 'text', placeholder: '(optional)', value }],
      buttons: [{ text: 'Skip', role: 'cancel' }, { text: 'Save', role: 'confirm' }],
      backdropDismiss: true,
    });
    await alert.present();
    const { role, data } = await alert.onDidDismiss();
    if (role !== 'confirm') return null;
    return (data?.values?.label ?? '') as string;
  }
}
