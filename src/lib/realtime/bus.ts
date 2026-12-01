import { EventEmitter } from 'events';

export interface RealtimeEventPayload {
  eventId: string;
  restaurantId: string;
  type:
    | 'OrderCreated'
    | 'OrderStatusChanged'
    | 'OrderEtaUpdated'
    | 'OrderPinged'
    | 'OrderPingAcknowledged'
    | 'PaymentConfirmed'
    | 'ServiceRequestCreated'
    | 'RestaurantStatusChanged';
  orderId?: string;
  version: number;
  timestamp: string;
  data: Record<string, unknown>;
}

declare global {
  var __qrdineRealtimeBus: EventEmitter | undefined;
}

function getBus(): EventEmitter {
  if (!global.__qrdineRealtimeBus) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(500);
    global.__qrdineRealtimeBus = emitter;
  }
  return global.__qrdineRealtimeBus;
}

export const realtimeBus = {
  publish(event: RealtimeEventPayload) {
    const bus = getBus();
    bus.emit(`restaurant:${event.restaurantId}`, event);
    if (event.orderId) {
      bus.emit(`order:${event.orderId}`, event);
    }
  },
  subscribeRestaurant(restaurantId: string, listener: (ev: RealtimeEventPayload) => void) {
    const bus = getBus();
    const channel = `restaurant:${restaurantId}`;
    bus.on(channel, listener);
    return () => {
      bus.off(channel, listener);
    };
  },
  subscribeOrder(orderId: string, listener: (ev: RealtimeEventPayload) => void) {
    const bus = getBus();
    const channel = `order:${orderId}`;
    bus.on(channel, listener);
    return () => {
      bus.off(channel, listener);
    };
  },
  getStats() {
    const bus = getBus();
    const eventNames = bus.eventNames();
    let totalSubscribers = 0;
    let restaurantChannels = 0;
    let orderChannels = 0;
    for (const name of eventNames) {
      const count = bus.listenerCount(name);
      totalSubscribers += count;
      if (typeof name === 'string') {
        if (name.startsWith('restaurant:')) restaurantChannels += 1;
        else if (name.startsWith('order:')) orderChannels += 1;
      }
    }
    return { totalSubscribers, restaurantChannels, orderChannels };
  },
};
