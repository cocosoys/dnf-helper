// 窗口设计配置：自动化坐标为设计客户区坐标系，坐标为相对客户区左上角的像素。
// 具体窗口的 profile 由调用方/任务包提供；这里只保留通用类，不内置任何游戏配置。
export class WindowProfile {
  constructor({ id, name, width, height, regions = {} }) {
    if (!id || typeof id !== 'string') throw new TypeError('WindowProfile 需要字符串 id');
    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
      throw new TypeError('WindowProfile 的 width/height 必须是正整数');
    }
    this.id = id;
    this.name = name || id;
    this.width = width;
    this.height = height;
    this.coordinateSpace = 'client';
    this.regions = Object.freeze({
      full: Object.freeze({ x: 0, y: 0, width, height }),
      ...regions,
    });
    Object.freeze(this);
  }

  /** 取命名区域，返回副本；不存在时抛错，避免静默用错坐标。 */
  region(name) {
    const rect = this.regions[name];
    if (!rect) throw new Error('窗口配置 ' + this.id + ' 不存在区域：' + String(name));
    return { ...rect };
  }

  /** 设计坐标 -> 实际客户区像素；尺寸一致时原样返回。 */
  scaleRect(rect, actualWidth = this.width, actualHeight = this.height) {
    if (!Number.isFinite(actualWidth) || actualWidth <= 0 || !Number.isFinite(actualHeight) || actualHeight <= 0) {
      throw new TypeError('实际窗口尺寸必须是正数');
    }
    if (actualWidth === this.width && actualHeight === this.height) return { ...rect };
    const sx = actualWidth / this.width;
    const sy = actualHeight / this.height;
    return {
      x: Math.round(rect.x * sx),
      y: Math.round(rect.y * sy),
      width: Math.max(1, Math.round(rect.width * sx)),
      height: Math.max(1, Math.round(rect.height * sy)),
    };
  }
}
