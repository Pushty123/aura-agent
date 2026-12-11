import os

# One fixed token secret for every test file. Without it, tokens made when one test
# file loads stop working after a later file points AURA_RELAY_DB at another database.
os.environ.setdefault("AURA_SECRET", "test-only-secret-not-for-production")
