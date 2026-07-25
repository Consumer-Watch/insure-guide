# Vendored Vapi GitOps

The GitOps engine in this directory is vendored from:

- Repository: https://github.com/VapiAI/gitops
- Commit: `148b3782fd98e22db4985891414d653f19d79606`
- License: Apache-2.0

Application-owned resources live under `resources/insure-guide/`. Update the
engine by reviewing a newer upstream commit and replacing the vendored engine
files while preserving application resources, state files, and environment
bindings.

At this pinned upstream HEAD, `npm run build` and the resource validator pass.
The upstream repository's own test fixtures still include expectations from
its earlier in-state hash format while the engine now uses the separate local
hash store, so its full `npm test` is not used as an application CI gate.
