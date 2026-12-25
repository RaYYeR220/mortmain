use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN, Vec};

/// Most tokens one address can be opened for. Keeps a renewal well inside the
/// resources that are fixed when the address is created.
pub const MAX_TOKENS: u32 = 5;

/// Longest chain an address can have. At 80 days per link this is about where the
/// ledger number itself runs out, so there is room if ledgers get faster.
pub const MAX_LINKS: u32 = 3_000;

/// Longest life of one renewal. Three quarters of it is less than the 180 days the
/// network allows today. With a much longer one, an address could work now, look
/// sound, and then accept no renewal for years.
pub const MAX_LIFE: u32 = 4_000_000;

/// A way out the owner may choose when the address is created.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Exit {
    /// Nobody can ever gain control of the address.
    None,
    /// After this many ledgers without activity, this ed25519 key may be added
    /// as a signer.
    After(u32, BytesN<32>),
}

/// Everything needed to recompute the renewal chain of an address.
///
/// The forwarder itself only acts on `to`, `tokens` and `floor`. The other
/// fields are stored so that anyone can rebuild and check the chain from
/// public data.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Plan {
    /// Sequence number the chain counts from.
    pub base: u64,
    /// Ledgers between two renewals.
    pub every: u32,
    /// Recovery key, if any.
    pub exit: Exit,
    /// Stroops of XLM that always stay behind as the account reserve.
    pub floor: i128,
    /// Ledgers one renewal stays valid.
    pub life: u32,
    /// Number of renewals in the chain.
    pub links: u32,
    /// Ledger at which the first renewal opens.
    pub start: u32,
    /// The only place money can go.
    pub to: Address,
    /// Tokens the address accepts.
    pub tokens: Vec<Address>,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Plan(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The address is already bound to a different plan.
    PlanMismatch = 1,
    /// The address has never been armed.
    NotArmed = 2,
    /// Nothing above the reserve to move.
    NothingToSweep = 3,
    /// The plan can never work or would send money in a circle.
    BadPlan = 4,
    /// The token is not part of the plan.
    TokenNotListed = 5,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Armed {
    #[topic]
    pub from: Address,
    pub to: Address,
    pub until: u32,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct Swept {
    #[topic]
    pub from: Address,
    #[topic]
    pub token: Address,
    pub to: Address,
    pub amount: i128,
}
