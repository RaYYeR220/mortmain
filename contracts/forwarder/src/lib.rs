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

/// Lifetime given to an address's record on every delivery: about 173 days.
const KEEP: u32 = 3_000_000;
/// The record is topped up only once a month's worth of it is gone.
const TOP_UP_BELOW: u32 = KEEP - 518_400;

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
    /// Storage lifetimes are deliberately not extended here. Rent would make
    /// the cost of this call depend on ledger state, and its limits are fixed
    /// years in advance. [`Forwarder::sweep`] extends them instead.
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

        let until = longest(until, plan.life, e.ledger().max_live_until_ledger());
        for token in plan.tokens.iter() {
            TokenClient::new(&e, &token).approve(&from, &me, &i128::MAX, &until);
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
    /// for the day the network asks accounts for a larger reserve than `floor`.
    ///
    /// Each delivery also keeps the address's record from being archived.
    pub fn sweep(e: Env, from: Address, token: Address, leave: i128) -> Result<i128, Error> {
        let me = e.current_contract_address();
        let plan = Self::plan(e.clone(), from.clone()).ok_or(Error::NotArmed)?;
        if !plan.tokens.contains(&token) {
            return Err(Error::TokenNotListed);
        }

        let client = TokenClient::new(&e, &token);
        let floor = if token == native(&e) { plan.floor } else { 0 };
        let amount = client.balance(&from) - floor.max(leave);
        if amount <= 0 {
            return Err(Error::NothingToSweep);
        }

        client.transfer_from(&me, &from, &plan.to, &amount);

        let key = DataKey::Plan(from.clone());
        e.storage()
            .persistent()
            .extend_ttl(&key, TOP_UP_BELOW, KEEP);
        e.deployer()
            .extend_ttl_for_contract_instance(me, TOP_UP_BELOW, KEEP);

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

/// The longest lifetime the network accepts, out of the three that every renewal
/// carries an authorisation for: all of `life`, three quarters of it, or half.
///
/// How long an allowance may live is a network setting, and a renewal fixed years
/// ago must not fail because it was lowered. The choice has to come from a fixed
/// list, because an authorisation covers exact arguments and nothing else. Half of
/// `life` still reaches the next renewal.
fn longest(until: u32, life: u32, limit: u32) -> u32 {
    let shorter = |quarters: u32| until.saturating_sub(life / 4 * quarters);
    (0..2)
        .map(shorter)
        .find(|u| *u <= limit)
        .unwrap_or(shorter(2))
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
