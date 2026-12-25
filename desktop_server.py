"""Serve the desktop window for the lifetime of the host's stdin pipe."""

import argparse
import sys
import threading

from app import Exhibition


def main():
    parser = argparse.ArgumentParser(description="One of 200 desktop worker")
    parser.add_argument("--offline", action="store_true", help="replay without credentials")
    args = parser.parse_args()

    with Exhibition(0, offline=args.offline) as server:
        worker = threading.Thread(target=server.serve_forever, args=(0.1,), daemon=True)
        worker.start()
        try:
            # This is the entire startup protocol. Keep all other data off stdout.
            print(server.origin + "/", flush=True)
            # A line asks us to stop. An empty read means the host exited,
            # including a crash that closed its end of the anonymous pipe.
            sys.stdin.buffer.readline()
        except (OSError, KeyboardInterrupt):
            pass
        finally:
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    main()
