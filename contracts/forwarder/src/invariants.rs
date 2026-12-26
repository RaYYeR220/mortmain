//! Random sequences of everything an outsider or the address itself can do.
//! Whatever the order, money is either still on the address or in its wallet, and
//! no delivery takes XLM that the next renewal needs.
use super::*;
use crate::test::{world, FakeNativeClient, World, START, XLM};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::StellarAssetClient,
    Address,
};

#[derive(Clone, Debug)]
enum Step {
    PayUsd(i128),
    PayXlm(i128),
    Arm {
        life: u32,
    },
    ArmWithAnotherWallet,
    ArmWithoutFloor,
    SweepUsd {
        leave: i128,
    },
    SweepXlm {
        leave: i128,
    },
    SweepUnlisted,
    /// The network votes for another account reserve.
    Demand(i128),
    Wait(u32),
}

fn step() -> impl Strategy<Value = Step> {
    prop_oneof![
        (1..50 * XLM).prop_map(Step::PayUsd),
        (1..10 * XLM).prop_map(Step::PayXlm),
        (0u32..40).prop_map(|life| Step::Arm { life }),
        Just(Step::ArmWithAnotherWallet),
        Just(Step::ArmWithoutFloor),
        (-XLM..60 * XLM).prop_map(|leave| Step::SweepUsd { leave }),
        (-XLM..12 * XLM).prop_map(|leave| Step::SweepXlm { leave }),
        Just(Step::SweepUnlisted),
        (0..8 * XLM).prop_map(Step::Demand),
        (1u32..30).prop_map(Step::Wait),
    ]
}

fn run(w: &World, steps: &[Step]) -> Result<(), TestCaseError> {
    let env = &w.env;
    let unlisted = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    StellarAssetClient::new(env, &unlisted).mint(&w.from, &XLM);
    let thief = Address::generate(env);
    let floor = w.plan().floor;
    let (mut usd, mut xlm, mut reserve) = (0, 0, 0);
    let mut bound = false;

    for step in steps {
        let now = env.ledger().sequence();
        let xlm_before = w.balance(&w.xlm, &w.from);
        match step {
            Step::PayUsd(n) => {
                w.pay_usd(*n);
                usd += n;
            }
            Step::PayXlm(n) => {
                w.pay_xlm(*n);
                xlm += n;
            }
            Step::Arm { life } => {
                w.fwd.arm(&w.from, &w.plan(), &(now + life));
                bound = true;
            }
            Step::ArmWithAnotherWallet if bound => {
                let plan = Plan {
                    to: thief.clone(),
                    ..w.plan()
                };
                let got = w.fwd.try_arm(&w.from, &plan, &(now + 40));
                prop_assert_eq!(got, Err(Ok(Error::PlanMismatch)));
            }
            Step::ArmWithoutFloor if bound => {
                let plan = Plan {
                    floor: 0,
                    ..w.plan()
                };
                let got = w.fwd.try_arm(&w.from, &plan, &(now + 40));
                prop_assert_eq!(got, Err(Ok(Error::PlanMismatch)));
            }
            Step::ArmWithAnotherWallet | Step::ArmWithoutFloor => {}
            Step::SweepUsd { leave } => {
                let _ = w.fwd.try_sweep(&w.from, &w.usd, leave);
            }
            Step::SweepXlm { leave } => {
                if let Ok(Ok(_)) = w.fwd.try_sweep(&w.from, &w.xlm, leave) {
                    let left = w.balance(&w.xlm, &w.from);
                    prop_assert!(left * 3 >= reserve * 4);
                }
            }
            Step::SweepUnlisted => {
                prop_assert!(w.fwd.try_sweep(&w.from, &unlisted, &0).is_err());
            }
            Step::Demand(n) => {
                FakeNativeClient::new(env, &w.xlm).demand(n);
                reserve = *n;
            }
            Step::Wait(n) => env.ledger().set_sequence_number(now + n),
        }

        let kept = w.balance(&w.xlm, &w.from);
        prop_assert_eq!(w.balance(&w.usd, &w.from) + w.balance(&w.usd, &w.to), usd);
        prop_assert_eq!(kept + w.balance(&w.xlm, &w.to), xlm);
        prop_assert!(kept >= floor.min(xlm_before));
        prop_assert_eq!(w.fwd.plan(&w.from), bound.then(|| w.plan()));
        for token in [&w.usd, &w.xlm] {
            prop_assert_eq!(w.balance(token, &thief), 0);
            prop_assert_eq!(w.balance(token, &w.fwd.address), 0);
        }
    }
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 256, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn money_only_ever_reaches_the_wallet(steps in prop::collection::vec(step(), 1..40)) {
        run(&world(), &steps)?;
    }
}

/// Guards against a vacuous property: the sequences do deliver money.
#[test]
fn the_steps_do_move_money() {
    let w = world();
    let steps = [
        Step::PayUsd(XLM),
        Step::PayXlm(6 * XLM),
        Step::Arm { life: 30 },
        Step::SweepUsd { leave: 0 },
        Step::SweepXlm { leave: 0 },
    ];
    run(&w, &steps).unwrap();
    assert_eq!(w.balance(&w.usd, &w.to), XLM);
    assert_eq!(w.balance(&w.xlm, &w.to), 2 * XLM);
    assert_eq!(
        FakeNativeClient::new(&w.env, &w.xlm).balance(&w.from),
        4 * XLM
    );
    assert_eq!(w.env.ledger().sequence(), START);

    // With a larger reserve the same delivery is refused until enough is left behind.
    let raised = [
        Step::PayXlm(6 * XLM),
        Step::Demand(6 * XLM),
        Step::SweepXlm { leave: 7 * XLM },
    ];
    let mut paid = steps.to_vec();
    paid.extend(raised);
    let w = world();
    run(&w, &paid).unwrap();
    assert_eq!(w.balance(&w.xlm, &w.to), 2 * XLM);
    paid.push(Step::SweepXlm { leave: 8 * XLM });
    let w = world();
    run(&w, &paid).unwrap();
    assert_eq!(w.balance(&w.xlm, &w.to), 4 * XLM);
}
