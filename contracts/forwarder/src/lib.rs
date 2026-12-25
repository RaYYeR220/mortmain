#![no_std]
//! The forwarder moves money from a keyless deposit address to the one wallet
//! named in that address's plan.
//!
//! It has no admin, no upgrade path and no constructor. A deposit address calls
//! [`Forwarder::arm`] through transactions that were fixed when the address was
//! created; everyone else can only call [`Forwarder::sweep`].

mod types;

pub use types::*;

use soroban_sdk::{contract, contractimpl, token::TokenClient, Address, Bytes, Env};

/// Lifetime given to everything an address depends on: about 173 days.
const KEEP: u32 = 3_000_000;
/// It is topped up only once a month's worth of it is gone.
const TOP_UP_BELOW: u32 = KEEP - 518_400;
const DAY: u32 = 17_280;

#[contract]
pub struct Forwarder;

#[contractimpl]
impl Forwarder {
    /// Renews the forwarder's allowance over every token in `plan` until ledger
    /// `until`, or for a shorter time if the network no longer allows that long.
    ///
    /// The first call binds `from` to `plan` for good; later calls must bring
    /// the same plan. Needs the authorisation of `from`.
    ///
    /// Also keeps the record of `from` and its token contracts from being archived
    /// before the next renewal. A renewal that meets an archived entry fails and is
    /// used up, and any stranger can submit it at that moment.
    pub fn arm(e: Env, from: Address, plan: Plan, until: u32) -> Result<(), Error> {
        from.require_auth();

        let me = e.current_contract_address();
        let key = DataKey::Plan(from.clone());
        let store = e.storage().persistent();
        match store.get::<_, Plan>(&key) {
            Some(bound) if bound != plan => return Err(Error::PlanMismatch),
            Some(_) => {}
            None => {
                check(&plan, &from, &me)?;
                store.set(&key, &plan);
            }
        }

        store.extend_ttl(&key, TOP_UP_BELOW, KEEP);

        let until = longest(until, plan.life, e.ledger().max_live_until_ledger());
        for token in plan.tokens.iter() {
            TokenClient::new(&e, &token).approve(&from, &me, &i128::MAX, &until);
            e.deployer()
                .extend_ttl_for_contract_instance(token, TOP_UP_BELOW, KEEP);
        }
        Armed {
            from,
            to: plan.to,
            until,
        }
        .publish(&e);
        Ok(())
    }

    /// Moves the balance of `token` from `from` to its wallet and returns the
    /// amount. Anyone may call it. XLM leaves the plan's `floor` behind.
    ///
    /// `leave` can keep more than that on the address, normally 0. It is there
    /// for the day the network asks accounts for a larger reserve than `floor`:
    /// a delivery that would leave too little for the next renewal fails.
    ///
    /// Each delivery also keeps the address's record and this contract alive.
    pub fn sweep(e: Env, from: Address, token: Address, leave: i128) -> Result<i128, Error> {
        let me = e.current_contract_address();
        let plan = Self::plan(e.clone(), from.clone()).ok_or(Error::NotArmed)?;
        if !plan.tokens.contains(&token) {
            return Err(Error::TokenNotListed);
        }

        let client = TokenClient::new(&e, &token);
        let is_xlm = token == native(&e);
        let rest = if is_xlm {
            plan.floor.max(leave)
        } else {
            leave.max(0)
        };
        let amount = client.balance(&from) - rest;
        if amount <= 0 {
            return Err(Error::NothingToSweep);
        }

        client.transfer_from(&me, &from, &plan.to, &amount);
        if is_xlm && plan.links > 1 {
            // Contracts cannot read the account reserve, but XLM refuses to move if
            // less than that would stay. A renewal needs one more entry than the
            // three or more an address always pays for, so a third on top is enough.
            client.transfer_from(&me, &from, &from, &((rest + 3) / 4));
        }

        let key = DataKey::Plan(from.clone());
        e.storage()
            .persistent()
            .extend_ttl(&key, TOP_UP_BELOW, KEEP);
        let deployer = e.deployer();
        deployer.extend_ttl_for_contract_instance(me.clone(), TOP_UP_BELOW, KEEP);
        // The code costs about a hundred times more to keep than a record. It is
        // shared, so each delivery pays for one day of it at most.
        deployer.extend_ttl_for_code_with_limits(me, KEEP, DAY, DAY);

        Swept {
            from,
            token,
            to: plan.to,
            amount,
        }
        .publish(&e);
        Ok(amount)
    }

    /// The plan `from` is bound to, if it was ever armed.
    pub fn plan(e: Env, from: Address) -> Option<Plan> {
        e.storage().persistent().get(&DataKey::Plan(from))
    }
}

/// The longest lifetime the network accepts, out of the four that every renewal
/// carries an authorisation for: all of `life`, three quarters, half, or a quarter.
///
/// How long an allowance may live is a network setting, and a renewal fixed years
/// ago must not fail because it was lowered. The choice has to come from a fixed
/// list, because an authorisation covers exact arguments and nothing else. Half of
/// `life` still reaches the next renewal. With a quarter, deliveries pause in
/// between, but the network's rules do not allow a limit below that.
fn longest(until: u32, life: u32, limit: u32) -> u32 {
    let shorter = |quarters: u32| until.saturating_sub(life / 4 * quarters);
    (0..3)
        .map(shorter)
        .find(|u| *u <= limit)
        .unwrap_or(shorter(3))
}

/// Refuses plans that could never deliver.
fn check(plan: &Plan, from: &Address, me: &Address) -> Result<(), Error> {
    let tokens = &plan.tokens;
    let repeated = (1..tokens.len()).any(|i| tokens.slice(..i).contains(tokens.get_unchecked(i)));
    let bad = tokens.is_empty()
        || tokens.len() > MAX_TOKENS
        || repeated
        || plan.to == *from
        || plan.to == *me
        || plan.floor < 0
        || plan.life > MAX_LIFE
        || plan.links == 0
        || plan.links > MAX_LINKS;
    if bad {
        Err(Error::BadPlan)
    } else {
        Ok(())
    }
}

/// Address of the native asset contract on whatever network this runs.
fn native(e: &Env) -> Address {
    let asset = Bytes::from_array(e, &[0, 0, 0, 0]);
    e.deployer().with_stellar_asset(asset).deployed_address()
}

#[cfg(test)]
mod invariants;
#[cfg(test)]
mod test;
