"""Chronological research pipeline; no trained result without supplied verified price history."""
import argparse
import csv
from datetime import date, timedelta
import hashlib
import json
import math
from pathlib import Path
import warnings
import numpy as np
from statsmodels.tsa.arima.model import ARIMA
from xgboost import XGBRegressor

def load_rows(path):
    with open(path, newline='', encoding='utf-8-sig') as stream: rows = list(csv.DictReader(stream))
    for row in rows:
        row['day'] = date.fromisoformat(row['week_end'])
        row['price'] = float(row['price_inr_quintal'])
        if not math.isfinite(row['price']) or row['price'] <= 0: raise ValueError('Invalid price.')
    rows.sort(key=lambda row: row['day'])
    if any(b['day']-a['day'] != timedelta(days=7) for a,b in zip(rows,rows[1:])):
        raise ValueError('History must contain consecutive weekly observations. No interpolation is performed.')
    if len(rows) < 80: raise ValueError(f'Need at least 80 consecutive observed weeks; found {len(rows)}.')
    identities={tuple(row.get(k,'') for k in ['market','commodity','variety']) for row in rows}
    if len(identities)>1: raise ValueError('Input mixes price series.')
    return rows

def features(rows, index, environment=False):
    previous=[r['price'] for r in rows[index-4:index]]; origin=rows[index-1]['day']
    values=list(reversed(previous))+[sum(previous)/4,previous[-1]-previous[0],math.sin(origin.timetuple().tm_yday/365.25*2*math.pi),math.cos(origin.timetuple().tm_yday/365.25*2*math.pi)]
    if environment:
        weather=next((r for r in reversed(rows[:index]) if r['day']<=origin-timedelta(days=14)),None)
        ndvi=next((r for r in reversed(rows[:index]) if r.get('ndvi') and float(r.get('ndvi_good_pixel_coverage') or 0)>=50 and r.get('ndvi_composite_end') and date.fromisoformat(r['ndvi_composite_end'])+timedelta(days=30)<=origin),None)
        def number(row, key): return float(row[key]) if row and row.get(key) else np.nan
        values += [number(weather,'temperature_c'),number(weather,'rainfall_mm'),number(ndvi,'ndvi')]
    return values

def fit_predict(rows, index, environment=False):
    past=np.array([r['price'] for r in rows[:index]])
    x=np.array([features(rows,i,environment) for i in range(4,index)])
    model=XGBRegressor(n_estimators=80,max_depth=2,learning_rate=.05,reg_lambda=10,random_state=0,n_jobs=1,verbosity=0)
    model.fit(x,past[4:]); xgb=float(model.predict(np.array([features(rows,index,environment)]))[0])
    with warnings.catch_warnings(record=True) as caught:
        fitted=ARIMA(past,order=(1,1,1)).fit()
    if not fitted.mle_retvals.get('converged', True): raise ValueError(f'ARIMA did not converge at origin {rows[index-1]["day"]}.')
    arima=float(fitted.forecast(1)[0])
    if not math.isfinite(xgb) or not math.isfinite(arima): raise ValueError('A model returned a nonfinite forecast.')
    return max(1,xgb),max(1,arima)

def run(rows, environment=False):
    folds=[]
    for i in range(len(rows)-24,len(rows)):
        xgb,arima=fit_predict(rows,i,environment)
        folds.append(dict(date=rows[i]['day'].isoformat(),actual=rows[i]['price'],last=rows[i-1]['price'],xgb=xgb,arima=arima,seasonal=rows[i-52]['price'] if i>=52 else None))
    validation,holdout=folds[:12],folds[12:]
    def predict(f,weight): return weight*f['xgb']+(1-weight)*f['arima']
    weights=[0,.25,.5,.75,1]
    selected=min(weights,key=lambda w:sum(abs(f['actual']-predict(f,w)) for f in validation))
    def score(fn):
        errors=[fn(f)-f['actual'] for f in holdout]
        return dict(mae=float(np.mean(np.abs(errors))),rmse=float(np.sqrt(np.mean(np.square(errors)))))
    scores={'ensemble':score(lambda f:predict(f,selected)),'XGBoost':score(lambda f:f['xgb']),'ARIMA(1,1,1)':score(lambda f:f['arima']),'last_price':score(lambda f:f['last'])}
    if all(f['seasonal'] is not None for f in holdout): scores['seasonal_52_week']=score(lambda f:f['seasonal'])
    xgb,arima=fit_predict(rows,len(rows),environment)
    for f in folds: f['ensemble']=predict(f,selected)
    return dict(mode='retrospective_environment_assumed_lags' if environment else 'price_only_research',
                weeks=len(rows),asOf=rows[-1]['day'].isoformat(),target=(rows[-1]['day']+timedelta(days=7)).isoformat(),
                stale=date.today()>rows[-1]['day']+timedelta(days=7),selectedXGBoostWeight=selected,predicted=selected*xgb+(1-selected)*arima,
                validationStart=validation[0]['date'],validationEnd=validation[-1]['date'],holdoutStart=holdout[0]['date'],scores=scores,folds=folds,
                note='Blend weight selected on 12 validation weeks, evaluated on 12 separate holdouts. Fixed XGBoost parameters and ARIMA order; no random split. Environmental mode assumes weather lag 14 days and MODIS publication lag 30 days; actual historical publication times are unknown. It is retrospective and must not be used to claim deployable environmental forecasting performance.')

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('features_csv');parser.add_argument('--output',required=True)
    parser.add_argument('--allow-retrospective-environment',action='store_true')
    args=parser.parse_args();rows=load_rows(args.features_csv);result=run(rows,args.allow_retrospective_environment)
    result['inputSHA256']=hashlib.sha256(Path(args.features_csv).read_bytes()).hexdigest()
    Path(args.output).parent.mkdir(parents=True,exist_ok=True);Path(args.output).write_text(json.dumps(result,indent=2,allow_nan=False)+'\n')
    print('Saved research evaluation:',args.output)
