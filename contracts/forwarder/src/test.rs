extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{
        storage::Persistent as _, Address as _, Deployer as _, EnvTestConfig, Events as _,
        Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    vec, Address, Env, Event as _, IntoVal as _, Vec,
};

pub const XLM: i128 = 10_000_000;
pub const START: u32 = 1_000;
const LIFE: u32 = 14;

/// Stands in for the native asset contract, which the test host cannot fund.
#[contract]
pub struct FakeNative;

#[contracttype]
enum K {
    Bal(Address),
    Allow(Address, Address),
    Reserve,
}

#[contractimpl]
impl FakeNative {
    /// Sets what an account has to keep, as a vote on the base reserve would.
    pub fn demand(e: Env, reserve: i128) {
        e.storage().persistent().set(&K::Reserve, &reserve);
    }
    pub fn mint(e: Env, to: Address, amount: i128) {
        let b = Self::balance(e.clone(), to.clone());
        e.storage().persistent().set(&K::Bal(to), &(b + amount));
    }
    pub fn balance(e: Env, id: Address) -> i128 {
        e.storage().persistent().get(&K::Bal(id)).unwrap_or(0)
    }
    pub fn approve(e: Env, from: Address, spender: Address, amount: i128, _until: u32) {
        from.require_auth();
        e.storage()
            .persistent()
            .set(&K::Allow(from, spender), &amount);
    }
    pub fn transfer_from(e: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        let key = K::Allow(from.clone(), spender);
        let left: i128 = e.storage().persistent().get(&key).unwrap_or(0);
        assert!(left >= amount);
        e.storage().persistent().set(&key, &(left - amount));
        let b = Self::balance(e.clone(), from.clone());
        let reserve: i128 = e.storage().persistent().get(&K::Reserve).unwrap_or(0);
        assert!(b - amount >= reserve);
        e.storage().persistent().set(&K::Bal(from), &(b - amount));
        Self::mint(e, to, amount);
    }
}

pub struct World {
    pub env: Env,
    pub fwd: ForwarderClient<'static>,
    pub from: Address,
    pub to: Address,
    pub usd: Address,
    pub xlm: Address,
}

pub fn world() -> World {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.mock_all_auths();
    env.ledger().set_sequence_number(START);
    let fwd = ForwarderClient::new(&env, &env.register(Forwarder, ()));
    let usd = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let xlm = native(&env);
    env.register_at(&xlm, FakeNative, ());
    World {
        fwd,
        from: Address::generate(&env),
        to: Address::generate(&env),
        usd,
        xlm,
        env,
    }
}

impl World {
    pub fn plan(&self) -> Plan {
        Plan {
            base: 7,
            every: 6,
            exit: Exit::None,
            floor: 4 * XLM,
            life: LIFE,
            links: 456,
            start: START,
            to: self.to.clone(),
            tokens: vec![&self.env, self.usd.clone(), self.xlm.clone()],
        }
    }
    fn arm(&self) {
        self.fwd.arm(&self.from, &self.plan(), &(START + LIFE));
    }
    pub fn pay_usd(&self, amount: i128) {
        StellarAssetClient::new(&self.env, &self.usd).mint(&self.from, &amount);
    }
    pub fn pay_xlm(&self, amount: i128) {
        FakeNativeClient::new(&self.env, &self.xlm).mint(&self.from, &amount);
    }
    pub fn balance(&self, token: &Address, who: &Address) -> i128 {
        TokenClient::new(&self.env, token).balance(who)
    }
    /// What the network makes an account keep.
    fn demand(&self, reserve: i128) {
        FakeNativeClient::new(&self.env, &self.xlm).demand(&reserve);
    }
    /// Ledgers the record of `from` still lives.
    fn record_ttl(&self) -> u32 {
        self.env.as_contract(&self.fwd.address, || {
            let key = DataKey::Plan(self.from.clone());
            self.env.storage().persistent().get_ttl(&key)
        })
    }
    fn instance_ttl(&self, contract: &Address) -> u32 {
        self.env.deployer().get_contract_instance_ttl(contract)
    }
    fn refuses(&self, plan: Plan) {
        assert_eq!(
            self.fwd.try_arm(&self.from, &plan, &(START + LIFE)),
            Err(Ok(Error::BadPlan))
        );
        assert_eq!(self.fwd.plan(&self.from), None);
    }
}

#[test]
fn arm_then_sweep_delivers_everything_to_plan_to() {
    let w = world();
    w.arm();
    w.pay_usd(25 * XLM);
    assert_eq!(w.fwd.sweep(&w.from, &w.usd, &0), 25 * XLM);
    assert_eq!(w.balance(&w.usd, &w.to), 25 * XLM);
    assert_eq!(w.balance(&w.usd, &w.from), 0);
}

#[test]
fn arm_and_sweep_publish_events() {
    let w = world();
    w.arm();
    let armed = Armed {
        from: w.from.clone(),
        to: w.to.clone(),
        until: START + LIFE,
    };
    let me = w.fwd.address.clone();
    assert_eq!(
        w.env.events().all().filter_by_contract(&me),
        [armed.to_xdr(&w.env, &me)]
    );
    w.pay_usd(XLM);
    w.fwd.sweep(&w.from, &w.usd, &0);
    let swept = Swept {
        from: w.from.clone(),
        token: w.usd.clone(),
        to: w.to.clone(),
        amount: XLM,
    };
    assert_eq!(
        w.env.events().all().filter_by_contract(&me),
        [swept.to_xdr(&w.env, &me)]
    );
}

#[test]
fn sweep_before_arm_is_not_armed() {
    let w = world();
    w.pay_usd(XLM);
    assert_eq!(
        w.fwd.try_sweep(&w.from, &w.usd, &0),
        Err(Ok(Error::NotArmed))
    );
}

#[test]
fn sweep_unlisted_token_is_refused() {
    let w = world();
    w.arm();
    let other = w
        .env
        .register_stellar_asset_contract_v2(Address::generate(&w.env))
        .address();
    StellarAssetClient::new(&w.env, &other).mint(&w.from, &XLM);
    assert_eq!(
        w.fwd.try_sweep(&w.from, &other, &0),
        Err(Ok(Error::TokenNotListed))
    );
}

#[test]
fn second_arm_with_other_plan_is_refused() {
    let w = world();
    w.arm();
    let elsewhere = Plan {
        to: Address::generate(&w.env),
        ..w.plan()
    };
    let lower_floor = Plan {
        floor: 0,
        ..w.plan()
    };
    for plan in [elsewhere, lower_floor] {
        assert_eq!(
            w.fwd.try_arm(&w.from, &plan, &(START + LIFE)),
            Err(Ok(Error::PlanMismatch))
        );
    }
    assert_eq!(w.fwd.plan(&w.from), Some(w.plan()));
}

#[test]
fn arm_needs_from_auth() {
    let w = world();
    w.env.set_auths(&[]);
    assert!(w.fwd.try_arm(&w.from, &w.plan(), &(START + LIFE)).is_err());
    assert_eq!(w.fwd.plan(&w.from), None);
}

#[test]
fn sweep_needs_no_auth_from_anyone_outside() {
    let w = world();
    w.arm();
    w.pay_usd(XLM);
    w.env.set_auths(&[]);
    assert_eq!(w.fwd.sweep(&w.from, &w.usd, &0), XLM);
}

#[test]
fn native_sweep_keeps_floor() {
    let w = world();
    w.arm();
    w.pay_xlm(3 * XLM);
    assert_eq!(
        w.fwd.try_sweep(&w.from, &w.xlm, &0),
        Err(Ok(Error::NothingToSweep))
    );
    w.pay_xlm(XLM);
    assert_eq!(
        w.fwd.try_sweep(&w.from, &w.xlm, &0),
        Err(Ok(Error::NothingToSweep))
    );
    w.pay_xlm(3 * XLM);
    assert_eq!(w.fwd.sweep(&w.from, &w.xlm, &0), 3 * XLM);
    assert_eq!(
        w.fwd.try_sweep(&w.from, &w.xlm, &0),
        Err(Ok(Error::NothingToSweep))
    );
    assert_eq!(w.balance(&w.xlm, &w.from), 4 * XLM);
    assert_eq!(w.balance(&w.xlm, &w.to), 3 * XLM);
}

#[test]
fn allowance_dies_after_until() {
    let w = world();
    w.arm();
    w.pay_usd(2 * XLM);
    w.env.ledger().set_sequence_number(START + LIFE);
    StellarAssetClient::new(&w.env, &w.usd).mint(&w.from, &XLM);
    assert_eq!(w.fwd.sweep(&w.from, &w.usd, &0), 3 * XLM);
    w.pay_usd(XLM);
    w.env.ledger().set_sequence_number(START + LIFE + 1);
    assert!(w.fwd.try_sweep(&w.from, &w.usd, &0).is_err());
    assert_eq!(w.balance(&w.usd, &w.from), XLM);
}

#[test]
fn rearm_same_plan_extends() {
    let w = world();
    w.arm();
    w.env.ledger().set_sequence_number(START + LIFE + 5);
    w.fwd.arm(&w.from, &w.plan(), &(START + 2 * LIFE + 5));
    w.pay_usd(XLM);
    w.env.ledger().set_sequence_number(START + 2 * LIFE + 5);
    assert_eq!(w.fwd.sweep(&w.from, &w.usd, &0), XLM);
}

#[test]
fn bad_plan_without_tokens() {
    let w = world();
    w.refuses(Plan {
        tokens: Vec::new(&w.env),
        ..w.plan()
    });
}

#[test]
fn bad_plan_with_six_tokens() {
    let w = world();
    let mut tokens = Vec::new(&w.env);
    for _ in 0..=MAX_TOKENS {
        tokens.push_back(Address::generate(&w.env));
    }
    w.refuses(Plan { tokens, ..w.plan() });
}

#[test]
fn bad_plan_with_a_duplicate_token() {
    let w = world();
    w.refuses(Plan {
        tokens: vec![&w.env, w.usd.clone(), w.xlm.clone(), w.usd.clone()],
        ..w.plan()
    });
}

#[test]
fn bad_plan_that_pays_itself() {
    let w = world();
    w.refuses(Plan {
        to: w.from.clone(),
        ..w.plan()
    });
}

#[test]
fn bad_plan_that_pays_the_forwarder() {
    let w = world();
    w.refuses(Plan {
        to: w.fwd.address.clone(),
        ..w.plan()
    });
}

#[test]
fn bad_plan_with_a_negative_floor() {
    let w = world();
    w.refuses(Plan {
        floor: -1,
        ..w.plan()
    });
}

#[test]
fn a_renewal_keeps_what_the_next_one_reads() {
    let w = world();
    w.arm();
    let all = |w: &World| {
        [
            w.record_ttl(),
            w.instance_ttl(&w.usd),
            w.instance_ttl(&w.xlm),
        ]
    };
    assert_eq!(all(&w), [KEEP; 3]);

    let later = START + 1_382_400;
    w.env.ledger().set_sequence_number(later);
    assert_eq!(all(&w), [KEEP - 1_382_400; 3]);
    w.fwd.arm(&w.from, &w.plan(), &(later + LIFE));
    assert_eq!(all(&w), [KEEP; 3]);
}

#[test]
fn a_delivery_keeps_the_record_and_the_forwarder_alive() {
    let w = world();
    w.arm();
    let month = 518_401;
    w.env.ledger().set_sequence_number(START + month);
    w.fwd.arm(&w.from, &w.plan(), &(START + month + LIFE));
    let (instance, code) = (
        w.instance_ttl(&w.fwd.address),
        w.env.deployer().get_contract_code_ttl(&w.fwd.address),
    );
    assert!(instance < KEEP && code < KEEP - DAY);

    w.pay_usd(2 * XLM);
    w.fwd.sweep(&w.from, &w.usd, &XLM);
    assert_eq!(w.record_ttl(), KEEP);
    assert_eq!(w.instance_ttl(&w.fwd.address), KEEP);
    // The code is large and shared by everyone, so one delivery pays for one day of it.
    assert_eq!(
        w.env.deployer().get_contract_code_ttl(&w.fwd.address),
        code + DAY
    );
}

#[test]
fn bad_plan_with_an_endless_chain() {
    let w = world();
    w.refuses(Plan {
        links: MAX_LINKS + 1,
        ..w.plan()
    });
}

#[test]
fn bad_plan_with_a_lifetime_that_leaves_it_dark() {
    let w = world();
    w.refuses(Plan {
        life: MAX_LIFE + 1,
        ..w.plan()
    });
    let longest = Plan {
        life: MAX_LIFE,
        ..w.plan()
    };
    w.fwd.arm(&w.from, &longest, &(START + LIFE));
}

#[test]
fn bad_plan_without_links() {
    let w = world();
    w.refuses(Plan {
        links: 0,
        ..w.plan()
    });
}

/// Arms with nothing but the authorisation a renewal carries: the call itself and
/// one `approve` per lifetime and token. Returns the end of the allowance.
fn arm_as_signed(w: &World, plan: &Plan, until: u32, lifetimes: &[u32]) -> Option<u32> {
    let e = &w.env;
    let me = &w.fwd.address;
    let approve = |token, until: &u32| MockAuthInvoke {
        contract: token,
        fn_name: "approve",
        args: (w.from.clone(), me.clone(), i128::MAX, *until).into_val(e),
        sub_invokes: &[],
    };
    let approvals: std::vec::Vec<_> = lifetimes
        .iter()
        .flat_map(|until| [approve(&w.usd, until), approve(&w.xlm, until)])
        .collect();
    let auth = MockAuth {
        address: &w.from,
        invoke: &MockAuthInvoke {
            contract: me,
            fn_name: "arm",
            args: (w.from.clone(), plan.clone(), until).into_val(e),
            sub_invokes: &approvals,
        },
    };
    let done = w.fwd.mock_auths(&[auth]).try_arm(&w.from, plan, &until);
    let armed = e.events().all().filter_by_contract(me);
    done.ok().map(|_| {
        let says = |until: &&u32| {
            let (from, to, until) = (w.from.clone(), w.to.clone(), **until);
            armed == [Armed { from, to, until }.to_xdr(e, me)]
        };
        *lifetimes.iter().find(says).unwrap()
    })
}

#[test]
fn a_renewal_picks_the_longest_lifetime_the_network_allows() {
    const LONG: u32 = 3_000_000;
    let full = START + LONG;
    let signed = [full, full - LONG / 4, full - LONG / 2, full - LONG / 4 * 3];
    // The network's limit, and what the renewal makes of it.
    for (limit, expected) in [
        (LONG, Some(signed[0])),
        (LONG - 1, Some(signed[1])),
        (LONG / 4 * 3, Some(signed[1])),
        (LONG / 4 * 3 - 1, Some(signed[2])),
        (LONG / 2, Some(signed[2])),
        (LONG / 2 - 1, Some(signed[3])),
        // The lowest limit the network's own rules allow.
        (1_054_080, Some(signed[3])),
        (LONG / 4, Some(signed[3])),
        (LONG / 4 - 1, None),
    ] {
        let w = world();
        w.env.ledger().set_max_entry_ttl(limit);
        let plan = Plan {
            life: LONG,
            ..w.plan()
        };
        assert_eq!(arm_as_signed(&w, &plan, full, &signed), expected, "{limit}");
        if expected.is_some() {
            w.pay_usd(XLM);
            assert_eq!(w.fwd.sweep(&w.from, &w.usd, &0), XLM);
        }
    }
}

#[test]
fn a_shorter_lifetime_works_only_because_it_was_signed() {
    const LONG: u32 = 3_000_000;
    let w = world();
    w.env.ledger().set_max_entry_ttl(LONG - 1);
    let plan = Plan {
        life: LONG,
        ..w.plan()
    };
    let full = START + LONG;
    assert_eq!(arm_as_signed(&w, &plan, full, &[full]), None);
    assert_eq!(w.fwd.plan(&w.from), None);
}

#[test]
fn the_caller_can_leave_more_behind_but_never_less_than_the_floor() {
    let w = world();
    w.arm();
    w.pay_xlm(10 * XLM);
    assert_eq!(w.fwd.sweep(&w.from, &w.xlm, &(6 * XLM)), 4 * XLM);
    assert_eq!(w.fwd.sweep(&w.from, &w.xlm, &i128::MIN), 2 * XLM);
    assert_eq!(w.balance(&w.xlm, &w.from), 4 * XLM);
    assert_eq!(
        w.fwd.try_sweep(&w.from, &w.xlm, &i128::MAX),
        Err(Ok(Error::NothingToSweep))
    );
}

#[test]
fn a_delivery_leaves_enough_xlm_for_the_next_renewal() {
    // A renewal needs one reserve more than the address holds between two of them,
    // which is at most a third on top. Without it the renewal fails, is used up, and
    // whatever arrives later is locked in.
    let w = world();
    w.arm();
    w.pay_xlm(10 * XLM);
    w.demand(3 * XLM);
    assert_eq!(w.fwd.sweep(&w.from, &w.xlm, &0), 6 * XLM);

    w.pay_xlm(6 * XLM);
    w.demand(3 * XLM + 1);
    assert!(w.fwd.try_sweep(&w.from, &w.xlm, &0).is_err());
    assert_eq!(w.balance(&w.xlm, &w.from), 10 * XLM);
    assert_eq!(w.fwd.sweep(&w.from, &w.xlm, &(5 * XLM)), 5 * XLM);
    assert_eq!(w.balance(&w.xlm, &w.from), 5 * XLM);
}

#[test]
fn a_plan_without_a_next_renewal_leaves_only_the_floor() {
    let w = world();
    let plan = Plan {
        links: 1,
        ..w.plan()
    };
    w.fwd.arm(&w.from, &plan, &(START + LIFE));
    w.pay_xlm(10 * XLM);
    w.demand(4 * XLM);
    assert_eq!(w.fwd.sweep(&w.from, &w.xlm, &0), 6 * XLM);
}
