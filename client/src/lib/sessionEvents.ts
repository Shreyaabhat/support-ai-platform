type Listener = () => void;

const listeners = new Set<Listener>();

// Lets the API client tell the rest of the app that the login has expired,
// without the client having to know anything about React.
export const sessionEvents = {
  onExpired(listener: Listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  emitExpired() {
    listeners.forEach((listener) => listener());
  },
};