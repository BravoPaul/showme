const ROW_WIDTH_CLASSES = ['sk-w-40', 'sk-w-100', 'sk-w-80', 'sk-w-65', 'sk-w-75', 'sk-w-50'];

function buildRowClasses(count: number): string[] {
  const safeCount = Math.max(1, Math.min(6, Math.round(Number(count) || 3)));
  const list: string[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    list.push(ROW_WIDTH_CLASSES[i % ROW_WIDTH_CLASSES.length]);
  }
  return list;
}

Component({
  properties: {
    rows: {
      type: Number,
      value: 3,
      observer(nextVal: number) {
        this.setData({ rowClasses: buildRowClasses(nextVal) });
      },
    },
  },

  data: {
    rowClasses: buildRowClasses(3),
  },

  lifetimes: {
    attached() {
      this.setData({ rowClasses: buildRowClasses(this.properties.rows) });
    },
  },
});
