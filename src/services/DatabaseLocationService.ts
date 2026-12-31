import { ValidationError } from "../domain/model";

export interface DatabaseLocationChange {
  mode: "move" | "select";
  source: string;
  target: string;
}

interface LocationDeps {
  current(): string;
  pending(): DatabaseLocationChange | null;
  savePending(value: DatabaseLocationChange | null): void;
  saveCurrent(path: string): void;
  exists(path: string): Promise<boolean>;
  validate(path: string): Promise<void>;
  copyClosed(source: string, target: string): Promise<void>;
}

/** 路径偏好独立于可分享设置；迁移只在启动、工作台尚未开始写入时执行。 */
export class DatabaseLocationService {
  constructor(private readonly deps: LocationDeps) {}

  async schedule(mode: DatabaseLocationChange["mode"], target: string): Promise<void> {
    const source = this.deps.current();
    if (source === target) throw new ValidationError("error-db-same");
    if (mode === "move") {
      if (await this.deps.exists(target)) throw new ValidationError("error-db-exists");
    } else {
      await this.deps.validate(target);
    }
    this.deps.savePending({ mode, source, target });
  }

  cancel(): void { this.deps.savePending(null); }

  async applyAtStartup(): Promise<string> {
    const change = this.deps.pending();
    if (!change) return this.deps.current();
    if (change.mode === "move") {
      if (await this.deps.exists(change.target)) throw new ValidationError("error-db-exists");
      await this.deps.copyClosed(change.source, change.target);
    }
    await this.deps.validate(change.target);
    // 校验完成才切换。原文件保留作备份，取消或失败都不改当前路径。
    this.deps.saveCurrent(change.target);
    this.deps.savePending(null);
    return change.target;
  }
}
