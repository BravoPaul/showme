declare namespace WechatMiniprogram {
  interface MenuButtonBoundingClientRect {
    width: number;
    height: number;
    top: number;
    right: number;
    bottom: number;
    left: number;
  }

  interface SafeArea {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  }

  interface WindowInfo {
    pixelRatio: number;
    windowWidth: number;
    windowHeight: number;
    statusBarHeight?: number;
    safeArea?: SafeArea;
  }

  interface GeneralCallbackResult {
    errMsg: string;
  }

  interface LoginSuccessCallbackResult {
    code: string;
    errMsg: string;
  }

  interface RequestSuccessCallbackResult<T = any> {
    data: T;
    statusCode: number;
    header: Record<string, string>;
  }

  interface UploadFileSuccessCallbackResult {
    data: string;
    statusCode: number;
  }

  interface DownloadFileSuccessCallbackResult {
    tempFilePath: string;
    statusCode: number;
  }

  interface MediaFile {
    tempFilePath: string;
    size: number;
    duration?: number;
    height?: number;
    width?: number;
    fileType: 'image' | 'video';
  }

  interface ChooseMediaSuccessCallbackResult {
    tempFiles: MediaFile[];
    type: 'image' | 'video';
  }

  interface RecorderManagerOnStopResult {
    tempFilePath: string;
    duration: number;
    fileSize: number;
  }

  interface RecorderManager {
    start(options?: {
      duration?: number;
      sampleRate?: number;
      numberOfChannels?: number;
      encodeBitRate?: number;
      format?: 'mp3' | 'aac' | 'wav' | 'PCM';
    }): void;
    stop(): void;
    onStart(cb: () => void): void;
    onStop(cb: (res: RecorderManagerOnStopResult) => void): void;
    onError(cb: (err: { errMsg: string }) => void): void;
  }

  interface CanvasImage {
    src: string;
    width: number;
    height: number;
    onload: (() => void) | null;
    onerror: ((err: any) => void) | null;
  }

  interface Canvas {
    width: number;
    height: number;
    getContext(type: '2d'): any;
    createImage(): CanvasImage;
  }

  interface NodesRef {
    fields(
      fields: { node?: boolean; size?: boolean; rect?: boolean },
      callback?: (res: any) => void
    ): SelectorQuery;
  }

  interface SelectorQuery {
    select(selector: string): NodesRef;
    exec(callback?: (res: any[]) => void): void;
  }

  interface CustomEvent<D = Record<string, any>> {
    detail: D;
    currentTarget: {
      dataset: Record<string, any>;
    };
    target: {
      dataset: Record<string, any>;
    };
  }

  interface FileSystemManager {
    readFile(options: {
      filePath: string;
      encoding?: 'base64' | 'utf8' | 'binary';
      success?: (res: { data: string | ArrayBuffer }) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    writeFile(options: {
      filePath: string;
      data: string | ArrayBuffer;
      encoding?: 'base64' | 'utf8' | 'binary';
      success?: () => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    unlink(options: {
      filePath: string;
      success?: () => void;
      fail?: (err: GeneralCallbackResult) => void;
      complete?: () => void;
    }): void;
  }

  interface InnerAudioContext {
    src: string;
    play(): void;
    pause(): void;
    stop(): void;
    destroy(): void;
    onPlay(cb: () => void): void;
    onStop(cb: () => void): void;
    onEnded(cb: () => void): void;
    onError(cb: (err: any) => void): void;
  }

  interface Wx {
    env: {
      USER_DATA_PATH: string;
    };
    login(options: {
      success?: (res: LoginSuccessCallbackResult) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    request<T = any>(options: {
      url: string;
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
      data?: any;
      header?: Record<string, string>;
      responseType?: 'text' | 'arraybuffer';
      timeout?: number;
      success?: (res: RequestSuccessCallbackResult<T>) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    compressImage(options: {
      src: string;
      quality?: number;
      success?: (res: { tempFilePath: string }) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    getFileSystemManager(): FileSystemManager;
    createInnerAudioContext(): InnerAudioContext;
    getSetting(options: {
      success?: (res: { authSetting: Record<string, boolean> }) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    uploadFile(options: {
      url: string;
      filePath: string;
      name: string;
      header?: Record<string, string>;
      formData?: Record<string, any>;
      success?: (res: UploadFileSuccessCallbackResult) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    downloadFile(options: {
      url: string;
      success?: (res: DownloadFileSuccessCallbackResult) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    chooseMedia(options: {
      count?: number;
      mediaType?: Array<'image' | 'video'>;
      sourceType?: Array<'album' | 'camera'>;
      sizeType?: Array<'original' | 'compressed'>;
      success?: (res: ChooseMediaSuccessCallbackResult) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    getRecorderManager(): RecorderManager;
    saveImageToPhotosAlbum(options: {
      filePath: string;
      success?: () => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    setClipboardData(options: {
      data: string;
      success?: () => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    getClipboardData(options: {
      success?: (res: { data: string }) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    previewImage(options: {
      current?: string;
      urls: string[];
    }): void;
    showToast(options: {
      title: string;
      icon?: 'success' | 'error' | 'loading' | 'none';
      duration?: number;
    }): void;
    showLoading(options: { title: string; mask?: boolean }): void;
    hideLoading(): void;
    showModal(options: {
      title: string;
      content: string;
      showCancel?: boolean;
      confirmText?: string;
      cancelText?: string;
      confirmColor?: string;
      success?: (res: { confirm: boolean; cancel: boolean }) => void;
    }): void;
    getStorageSync(key: string): any;
    setStorageSync(key: string, data: any): void;
    removeStorageSync(key: string): void;
    switchTab(options: { url: string; fail?: (err: any) => void }): void;
    redirectTo(options: { url: string; fail?: (err: any) => void }): void;
    reLaunch(options: { url: string; fail?: (err: any) => void }): void;
    navigateTo(options: { url: string; fail?: (err: any) => void }): void;
    navigateBack(options?: { delta?: number; fail?: (err: any) => void }): void;
    stopPullDownRefresh(): void;
    getWindowInfo(): WindowInfo;
    getSystemInfoSync(): WindowInfo;
    getMenuButtonBoundingClientRect(): MenuButtonBoundingClientRect;
    createSelectorQuery(): SelectorQuery;
    canvasToTempFilePath(options: {
      canvas?: Canvas;
      destWidth?: number;
      destHeight?: number;
      fileType?: 'png' | 'jpg';
      quality?: number;
      success?: (res: { tempFilePath: string }) => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    authorize(options: {
      scope: string;
      success?: () => void;
      fail?: (err: GeneralCallbackResult) => void;
    }): void;
    openSetting(options?: {
      success?: (res: { authSetting: Record<string, boolean> }) => void;
    }): void;
  }
}

declare const wx: WechatMiniprogram.Wx;
declare function setTimeout(cb: () => void, ms?: number): number;
declare function clearTimeout(id?: number): void;
declare function setInterval(cb: () => void, ms?: number): number;
declare function clearInterval(id?: number): void;
declare const console: {
  log(...args: any[]): void;
  warn(...args: any[]): void;
  error(...args: any[]): void;
};
declare function App<T extends Record<string, any> = Record<string, any>>(options: T): void;
declare function Page<D extends Record<string, any> = Record<string, any>, M extends Record<string, any> = Record<string, any>>(
  options: {
    data?: D;
    onLoad?: (query: Record<string, string>) => void;
    onShow?: () => void;
    onReady?: () => void;
    onHide?: () => void;
    onUnload?: () => void;
    onPullDownRefresh?: () => void;
  } & M &
    ThisType<{ data: D; setData: (patch: Partial<D>, cb?: () => void) => void } & M>
): void;
declare function Component<
  D extends Record<string, any> = Record<string, any>,
  P extends Record<string, any> = Record<string, any>,
  M extends Record<string, (...args: any[]) => any> = Record<string, (...args: any[]) => any>
>(
  options: {
    options?: Record<string, any>;
    properties?: P;
    data?: D;
    lifetimes?: {
      created?: () => void;
      attached?: () => void;
      ready?: () => void;
      detached?: () => void;
    };
    methods?: M;
  } & ThisType<{
    data: D & Record<string, any>;
    properties: Record<string, any>;
    setData: (patch: Partial<D>, cb?: () => void) => void;
    triggerEvent: (name: string, detail?: any, options?: Record<string, any>) => void;
  } & M>
): void;
declare function getApp<T = any>(): T;
