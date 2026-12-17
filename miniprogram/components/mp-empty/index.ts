const MINIMAL_ART_SVG =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='96' viewBox='0 0 120 96' fill='none'%3E%3Crect x='22' y='14' width='76' height='68' rx='14' fill='%23FFFFFF' stroke='%23E5E7EB' stroke-width='2'/%3E%3Crect x='36' y='30' width='32' height='6' rx='3' fill='%23E5E7EB'/%3E%3Crect x='36' y='44' width='48' height='6' rx='3' fill='%23F2F4F7'/%3E%3Crect x='36' y='58' width='24' height='6' rx='3' fill='%23F2F4F7'/%3E%3Ccircle cx='80' cy='33' r='4' fill='%23E62E2D'/%3E%3C/svg%3E";

Component({
  properties: {
    title: {
      type: String,
      value: '暂无数据',
    },
    subtitle: {
      type: String,
      value: '',
    },
    actionText: {
      type: String,
      value: '',
    },
    compact: {
      type: Boolean,
      value: false,
    },
  },

  data: {
    artUri: MINIMAL_ART_SVG,
  },

  methods: {
    onActionTap() {
      this.triggerEvent('action');
    },
  },
});
