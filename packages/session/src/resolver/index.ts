export {
    ChildResolverClient,
    RESOLUTION_DEADLINE_MS,
    ResolverUnavailableError,
    type ChildResolverClientOptions,
    type ResolverClient,
    type ResolverLaunch,
    type ResolverProcess,
    type ResolverProcessFactory,
} from './resolver_client.ts'
export type {
    BatchMessage,
    ChildMessage,
    ChildSettings,
    NotFoundAnswer,
    ResolveAnswer,
    ResolvedAnswer,
    ResolveKind,
    ResolveRequest,
    ResolutionRead,
} from './protocol.ts'
