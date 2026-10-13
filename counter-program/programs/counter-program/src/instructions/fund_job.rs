use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

use crate::error::ErrorCode;
use crate::{Job, JobStatus, JOB_SEED, VAULT_SEED};

#[derive(Accounts)]
pub struct FundJob<'info> {
    #[account(mut)]
    pub customer: Signer<'info>,

    #[account(
        mut,
        has_one = customer @ ErrorCode::NotCustomer,
        has_one = mint,
        seeds = [JOB_SEED.as_bytes(), job.customer.as_ref(), &job.job_id.to_le_bytes()],
        bump = job.bump
    )]
    pub job: Account<'info, Job>,

    pub mint: Account<'info, Mint>,

    #[account(mut, token::mint = mint, token::authority = customer)]
    pub customer_token: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = customer,
        seeds = [VAULT_SEED.as_bytes(), job.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = job
    )]
    pub vault: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<FundJob>) -> Result<()> {
    require!(ctx.accounts.job.status == JobStatus::Created, ErrorCode::WrongStatus);

    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.customer_token.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.customer.to_account_info(),
            },
        ),
        ctx.accounts.job.amount,
    )?;

    ctx.accounts.job.status = JobStatus::Funded;
    Ok(())
}
